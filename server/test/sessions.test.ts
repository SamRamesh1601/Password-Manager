import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { Pool } from "mysql2/promise";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";

const config: AppConfig = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    DB_NAME: process.env.TEST_DB_NAME || "password_manager_test",
    AUTH_RATE_LIMIT_MAX: "10000",
    COOKIE_SECURE: "false",
});

const runId = randomUUID().slice(0, 8);
const PREFIX = "v2s-%@example.test";
const CSRF = { "x-pm-client": "1" };
let app: FastifyInstance;
let pool: Pool;

const cookieOf = (response: LightMyRequestResponse) => {
    const header = response.headers["set-cookie"];
    const raw = Array.isArray(header) ? header[0] : header;
    assert.ok(raw);
    return raw.split(";")[0];
};

async function cleanup() {
    await pool.execute("DELETE FROM vault_spaces WHERE owner_id IN (SELECT id FROM users WHERE email LIKE ?)", [PREFIX]);
    await pool.execute("DELETE FROM users WHERE email LIKE ?", [PREFIX]);
}

before(async () => {
    await migrate(config);
    const built = await buildApp(config);
    app = built.app;
    pool = built.pool;
    await cleanup();
});
after(async () => {
    await cleanup();
    await app.close();
});

describe("sessions", () => {
    it("lists own sessions, revokes another one, and revokes all others", async () => {
        const email = `v2s-${runId}-a@example.test`;
        const authKey = randomBytes(32).toString("hex");
        const first = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, authKey }, headers: { "user-agent": "Chrome/1 Windows" } });
        const second = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, authKey }, headers: { "user-agent": "Firefox/1 Linux" } });
        const third = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, authKey } });
        const [c1, c2, c3] = [cookieOf(first), cookieOf(second), cookieOf(third)];

        const list = await app.inject({ method: "GET", url: "/api/auth/sessions", headers: { cookie: c1 } });
        assert.equal(list.statusCode, 200);
        const sessions = list.json().sessions as Array<{ id: number; current: boolean; device: string }>;
        assert.equal(sessions.length, 3);
        assert.equal(sessions.filter((session) => session.current).length, 1);
        assert.ok(sessions.some((session) => session.device === "Firefox on Linux"));

        const other = sessions.find((session) => !session.current)!;
        const current = sessions.find((session) => session.current)!;
        const self = await app.inject({ method: "DELETE", url: `/api/auth/sessions/${current.id}`, headers: { cookie: c1, ...CSRF } });
        assert.equal(self.statusCode, 400);

        const noHeader = await app.inject({ method: "DELETE", url: `/api/auth/sessions/${other.id}`, headers: { cookie: c1 } });
        assert.equal(noHeader.statusCode, 403);

        const revoke = await app.inject({ method: "DELETE", url: `/api/auth/sessions/${other.id}`, headers: { cookie: c1, ...CSRF } });
        assert.equal(revoke.statusCode, 204);

        const all = await app.inject({ method: "POST", url: "/api/auth/sessions/revoke-others", headers: { cookie: c1, ...CSRF } });
        assert.equal(all.statusCode, 204);
        assert.equal((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: c1 } })).statusCode, 200);
        for (const cookie of [c2, c3]) {
            assert.equal((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } })).statusCode, 401);
        }
    });

    it("cannot see or revoke another user's sessions", async () => {
        const mk = async (name: string) => {
            const response = await app.inject({
                method: "POST",
                url: "/api/auth/register",
                payload: { email: `v2s-${runId}-${name}@example.test`, authKey: randomBytes(32).toString("hex") },
            });
            return cookieOf(response);
        };
        const alice = await mk("alice");
        const bob = await mk("bob");
        const bobSession = (await app.inject({ method: "GET", url: "/api/auth/sessions", headers: { cookie: bob } })).json().sessions[0];
        const attempt = await app.inject({ method: "DELETE", url: `/api/auth/sessions/${bobSession.id}`, headers: { cookie: alice, ...CSRF } });
        assert.equal(attempt.statusCode, 404);
        assert.equal((await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: bob } })).statusCode, 200);
    });
});
