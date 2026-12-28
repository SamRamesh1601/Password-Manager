import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { Pool } from "mysql2/promise";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { hashSessionToken } from "../src/security.js";

const config: AppConfig = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    DB_NAME: process.env.TEST_DB_NAME || "password_manager_test",
    AUTH_RATE_LIMIT_MAX: "10000",
    COOKIE_SECURE: "false",
});

const runId = randomUUID().slice(0, 8);
const emailFor = (name: string) => `test-${runId}-${name}@example.test`;
const newAuthKey = () => randomBytes(32).toString("hex");

let app: FastifyInstance;
let pool: Pool;

function sessionCookie(response: LightMyRequestResponse): string {
    const header = response.headers["set-cookie"];
    const raw = Array.isArray(header) ? header[0] : header;
    assert.ok(raw, "expected a session cookie in the response");
    return raw.split(";")[0];
}

async function register(name: string, authKey = newAuthKey()) {
    const email = emailFor(name);
    const response = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, authKey } });
    assert.equal(response.statusCode, 201);
    return { email, authKey, cookie: sessionCookie(response), userId: response.json().user.id as number };
}

function sampleVault(label: string) {
    return {
        format: "personal-password-manager" as const,
        version: 1 as const,
        kdf: "PBKDF2-SHA-256" as const,
        iterations: 600_000,
        salt: Buffer.from("0123456789abcdef").toString("base64"),
        iv: Buffer.from("0123456789ab").toString("base64"),
        ciphertext: Buffer.from(`encrypted:${label}`).toString("base64"),
    };
}

// vault_spaces.owner_id is ON DELETE RESTRICT (never silently delete a vault others may depend on),
// so tests remove the vaults they created before removing the users.
async function cleanupTestUsers() {
    await pool.execute("DELETE FROM vault_spaces WHERE owner_id IN (SELECT id FROM users WHERE email LIKE ?)", ["test-%@example.test"]);
    await pool.execute("DELETE FROM users WHERE email LIKE ?", ["test-%@example.test"]);
}

before(async () => {
    await migrate(config);
    const built = await buildApp(config);
    app = built.app;
    pool = built.pool;
    await cleanupTestUsers();
});

after(async () => {
    await cleanupTestUsers();
    await app.close();
});

describe("health", () => {
    it("reports ok when the database is reachable", async () => {
        const response = await app.inject({ method: "GET", url: "/api/health" });
        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.json(), { status: "ok" });
    });
});

describe("auth", () => {
    it("registers an account, sets an httpOnly session cookie, and returns the current user", async () => {
        const email = emailFor("register");
        const authKey = newAuthKey();
        const response = await app.inject({
            method: "POST",
            url: "/api/auth/register",
            payload: { email: `  ${email.toUpperCase()}  `, authKey },
        });

        assert.equal(response.statusCode, 201);
        assert.equal(response.json().user.email, email);
        assert.equal(typeof response.json().user.id, "number");

        const rawCookie = response.headers["set-cookie"];
        const cookieHeader = (Array.isArray(rawCookie) ? rawCookie[0] : rawCookie) ?? "";
        assert.match(cookieHeader, /pm_session=/);
        assert.match(cookieHeader, /HttpOnly/i);
        assert.match(cookieHeader, /SameSite=Lax/i);

        const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: sessionCookie(response) } });
        assert.equal(me.statusCode, 200);
        assert.deepEqual(me.json().user, response.json().user);
    });

    it("rejects duplicate emails case-insensitively and invalid payloads", async () => {
        const { email } = await register("duplicate");
        const duplicate = await app.inject({
            method: "POST",
            url: "/api/auth/register",
            payload: { email: email.toUpperCase(), authKey: newAuthKey() },
        });
        assert.equal(duplicate.statusCode, 409);
        assert.match(duplicate.json().error, /already exists/i);

        const badEmail = await app.inject({
            method: "POST",
            url: "/api/auth/register",
            payload: { email: "not-an-email", authKey: newAuthKey() },
        });
        assert.equal(badEmail.statusCode, 400);

        const badKey = await app.inject({
            method: "POST",
            url: "/api/auth/register",
            payload: { email: emailFor("badkey"), authKey: "too-short" },
        });
        assert.equal(badKey.statusCode, 400);
    });

    it("logs in with the derived auth key, rejects wrong credentials, and revokes sessions on logout", async () => {
        const { email, authKey, cookie } = await register("login");

        const wrongKey = await app.inject({
            method: "POST",
            url: "/api/auth/login",
            payload: { email, authKey: newAuthKey() },
        });
        assert.equal(wrongKey.statusCode, 401);

        const unknownEmail = await app.inject({
            method: "POST",
            url: "/api/auth/login",
            payload: { email: emailFor("nobody"), authKey },
        });
        assert.equal(unknownEmail.statusCode, 401);
        assert.equal(unknownEmail.json().error, wrongKey.json().error);

        const login = await app.inject({
            method: "POST",
            url: "/api/auth/login",
            payload: { email: ` ${email.toUpperCase()} `, authKey },
        });
        assert.equal(login.statusCode, 200);
        assert.equal(login.json().user.email, email);
        const loginCookie = sessionCookie(login);

        const logout = await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie: loginCookie } });
        assert.equal(logout.statusCode, 204);

        const meAfterLogout = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: loginCookie } });
        assert.equal(meAfterLogout.statusCode, 401);

        // The original registration session is independent of the login session.
        const meOriginal = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
        assert.equal(meOriginal.statusCode, 200);
    });

    it("rejects missing and expired sessions", async () => {
        const anonymous = await app.inject({ method: "GET", url: "/api/auth/me" });
        assert.equal(anonymous.statusCode, 401);

        const { cookie } = await register("expired");
        const token = decodeURIComponent(cookie.split("=")[1]);
        await pool.execute("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", [
            new Date(Date.now() - 60_000),
            hashSessionToken(token),
        ]);

        const expired = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
        assert.equal(expired.statusCode, 401);
        assert.match(expired.json().error, /expired/i);

        const [rows] = await pool.execute("SELECT id FROM sessions WHERE token_hash = ?", [hashSessionToken(token)]);
        assert.equal((rows as unknown[]).length, 0);
    });
});

describe("vault", () => {
    it("stores and returns the encrypted vault envelope for the signed-in user", async () => {
        const { cookie } = await register("vault-crud");

        const empty = await app.inject({ method: "GET", url: "/api/vault", headers: { cookie } });
        assert.equal(empty.statusCode, 200);
        assert.deepEqual(empty.json(), { vault: null });

        const first = sampleVault("first");
        const put = await app.inject({ method: "PUT", url: "/api/vault", headers: { cookie }, payload: { vault: first } });
        assert.equal(put.statusCode, 200);
        assert.deepEqual(put.json(), { ok: true });

        const fetched = await app.inject({ method: "GET", url: "/api/vault", headers: { cookie } });
        assert.equal(fetched.statusCode, 200);
        assert.deepEqual(fetched.json().vault, first);

        const second = sampleVault("second");
        const update = await app.inject({ method: "PUT", url: "/api/vault", headers: { cookie }, payload: { vault: second } });
        assert.equal(update.statusCode, 200);

        const fetchedAgain = await app.inject({ method: "GET", url: "/api/vault", headers: { cookie } });
        assert.deepEqual(fetchedAgain.json().vault, second);
    });

    it("validates the envelope and requires authentication", async () => {
        const { cookie } = await register("vault-validation");

        const anonymousGet = await app.inject({ method: "GET", url: "/api/vault" });
        assert.equal(anonymousGet.statusCode, 401);

        const anonymousPut = await app.inject({ method: "PUT", url: "/api/vault", payload: { vault: sampleVault("anon") } });
        assert.equal(anonymousPut.statusCode, 401);

        const invalid = await app.inject({
            method: "PUT",
            url: "/api/vault",
            headers: { cookie },
            payload: { vault: { ...sampleVault("invalid"), format: "something-else" } },
        });
        assert.equal(invalid.statusCode, 400);

        const missing = await app.inject({ method: "PUT", url: "/api/vault", headers: { cookie }, payload: {} });
        assert.equal(missing.statusCode, 400);

        const extraField = await app.inject({
            method: "PUT",
            url: "/api/vault",
            headers: { cookie },
            payload: { vault: { ...sampleVault("extra"), plaintext: "never store this" } },
        });
        assert.equal(extraField.statusCode, 400);
    });

    it("keeps each user's vault isolated", async () => {
        const alice = await register("isolation-alice");
        const bob = await register("isolation-bob");

        await app.inject({ method: "PUT", url: "/api/vault", headers: { cookie: alice.cookie }, payload: { vault: sampleVault("alice") } });

        const bobBefore = await app.inject({ method: "GET", url: "/api/vault", headers: { cookie: bob.cookie } });
        assert.deepEqual(bobBefore.json(), { vault: null });

        await app.inject({ method: "PUT", url: "/api/vault", headers: { cookie: bob.cookie }, payload: { vault: sampleVault("bob") } });

        const aliceAfter = await app.inject({ method: "GET", url: "/api/vault", headers: { cookie: alice.cookie } });
        const bobAfter = await app.inject({ method: "GET", url: "/api/vault", headers: { cookie: bob.cookie } });
        assert.deepEqual(aliceAfter.json().vault, sampleVault("alice"));
        assert.deepEqual(bobAfter.json().vault, sampleVault("bob"));
    });

    it("returns JSON errors for unknown routes", async () => {
        const response = await app.inject({ method: "GET", url: "/api/does-not-exist" });
        assert.equal(response.statusCode, 404);
        assert.deepEqual(response.json(), { error: "Not found." });
    });
});
