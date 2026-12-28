import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";

// Unique email prefix so this file can run in parallel with the other DB test files.
const config: AppConfig = loadConfig({ ...process.env, NODE_ENV: "test", DB_NAME: process.env.TEST_DB_NAME || "password_manager_test", AUTH_RATE_LIMIT_MAX: "10000", COOKIE_SECURE: "false" });
const runId = randomUUID().slice(0, 8);
const PREFIX = "v2c-%@example.test";
const CSRF = { "x-pm-client": "1" };
let app: FastifyInstance;
let pool: Pool;

const b64 = (n: number) => randomBytes(n).toString("base64");
const keyRecord = (over: Record<string, unknown> = {}) => ({
    algorithm: "ECDH-P256",
    publicKey: b64(91),
    encryptedPrivateKey: b64(131),
    privateKeyNonce: b64(12),
    kdf: "PBKDF2-SHA-256",
    kdfIterations: 600000,
    kdfSalt: b64(16),
    encryptionVersion: 1,
    ...over,
});
const envelope = () => ({ encapsulatedKey: b64(65), wrappedKey: b64(48), encryptionVersion: 1 });
const sealed = (over: Record<string, unknown> = {}) => ({ nonce: b64(12), ciphertext: b64(80), keyVersion: 1, encryptionVersion: 1, ...over });

function cookieOf(response: LightMyRequestResponse): string {
    const header = response.headers["set-cookie"];
    const raw = Array.isArray(header) ? header[0] : header;
    assert.ok(raw);
    return raw.split(";")[0];
}
async function register(name: string) {
    const response = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: `v2c-${runId}-${name}@example.test`, authKey: randomBytes(32).toString("hex") } });
    assert.equal(response.statusCode, 201);
    return { cookie: cookieOf(response), userId: response.json().user.id as number };
}
type User = Awaited<ReturnType<typeof register>>;
const call = (user: User, method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown, withCsrf = true) =>
    app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: user.cookie, ...(withCsrf ? CSRF : {}) } });

async function personalVaultId(user: User): Promise<string> {
    const r = await call(user, "GET", "/api/vaults?relation=personal");
    return r.json().vaults[0].id as string;
}
/** Registers a user with a key record and an initialized personal vault. */
async function readyUser(name: string) {
    const user = await register(name);
    assert.equal((await call(user, "PUT", "/api/keys/me", keyRecord())).statusCode, 201);
    const vaultId = await personalVaultId(user);
    assert.equal((await call(user, "PUT", `/api/vaults/${vaultId}/envelope/me`, envelope())).statusCode, 201);
    return { user, vaultId };
}
async function addMember(vaultId: string, user: User, role: string) {
    await pool.execute("INSERT INTO vault_members (vault_id, user_id, role, status, joined_at) VALUES (?, ?, ?, 'active', CURRENT_TIMESTAMP(3))", [vaultId, user.userId, role]);
}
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

describe("user key records", () => {
    it("are created once, readable by the owner only, and never replaced", async () => {
        const user = await register("keys1");
        assert.equal((await call(user, "GET", "/api/keys/me")).statusCode, 404);
        const created = await call(user, "PUT", "/api/keys/me", keyRecord());
        assert.equal(created.statusCode, 201);
        assert.equal(created.headers["cache-control"], "no-store");
        assert.equal(created.json().keys.publicKeyFingerprint.length, 64);
        assert.equal((await call(user, "PUT", "/api/keys/me", keyRecord())).json().code, "KEYS_EXIST");
        const other = await register("keys2");
        assert.equal((await call(other, "GET", "/api/keys/me")).statusCode, 404);
    });
    it("validate shape, sizes, algorithms and CSRF header", async () => {
        const user = await register("keys3");
        for (const bad of [
            keyRecord({ publicKey: b64(65) }),
            keyRecord({ kdfSalt: b64(8) }),
            keyRecord({ privateKeyNonce: b64(16) }),
            keyRecord({ kdfIterations: 1000 }),
            keyRecord({ algorithm: "RSA" }),
            keyRecord({ kdf: "scrypt" }),
            keyRecord({ encryptionVersion: 2 }),
            keyRecord({ publicKey: "not base64!" }),
            { ...keyRecord(), extra: 1 },
        ]) {
            assert.equal((await call(user, "PUT", "/api/keys/me", bad)).statusCode, 400);
        }
        assert.equal((await call(user, "PUT", "/api/keys/me", keyRecord(), false)).statusCode, 403);
        assert.equal((await app.inject({ method: "GET", url: "/api/keys/me" })).statusCode, 401);
    });
});

describe("vault key envelope", () => {
    it("initializes a vault once, only for the owner, and only after a key record exists", async () => {
        const owner = await register("env1");
        const vaultId = await personalVaultId(owner);
        assert.equal((await call(owner, "PUT", `/api/vaults/${vaultId}/envelope/me`, envelope())).json().code, "KEYS_NOT_FOUND");
        await call(owner, "PUT", "/api/keys/me", keyRecord());
        assert.equal((await call(owner, "GET", `/api/vaults/${vaultId}/envelope/me`)).statusCode, 404);
        const ok = await call(owner, "PUT", `/api/vaults/${vaultId}/envelope/me`, envelope());
        assert.equal(ok.statusCode, 201);
        assert.equal(ok.json().envelope.keyVersion, 1);
        assert.equal((await call(owner, "PUT", `/api/vaults/${vaultId}/envelope/me`, envelope())).json().code, "VAULT_ALREADY_READY");
        assert.equal((await call(owner, "GET", `/api/vaults/${vaultId}/envelope/me`)).statusCode, 200);
        const [rows] = await pool.execute<RowDataPacket[]>("SELECT crypto_state FROM vault_spaces WHERE id = ?", [vaultId]);
        assert.equal(rows[0].crypto_state, "ready");
    });
    it("rejects malformed envelopes, non-owners and non-members", async () => {
        const owner = await register("env2");
        await call(owner, "PUT", "/api/keys/me", keyRecord());
        const project = (await call(owner, "POST", "/api/vaults", { name: "P" })).json().vault.id as string;
        const editor = await register("env3");
        const stranger = await register("env4");
        await addMember(project, editor, "editor");
        assert.equal((await call(owner, "PUT", `/api/vaults/${project}/envelope/me`, { ...envelope(), wrappedKey: b64(40) })).statusCode, 400);
        assert.equal((await call(owner, "PUT", `/api/vaults/${project}/envelope/me`, { ...envelope(), encapsulatedKey: b64(33) })).statusCode, 400);
        assert.equal((await call(editor, "PUT", `/api/vaults/${project}/envelope/me`, envelope())).statusCode, 403);
        assert.equal((await call(stranger, "PUT", `/api/vaults/${project}/envelope/me`, envelope())).statusCode, 404);
        assert.equal((await call(stranger, "GET", `/api/vaults/${project}/envelope/me`)).statusCode, 404);
    });
});

describe("credentials", () => {
    it("refuse writes until the vault has a key", async () => {
        const user = await register("c0");
        await call(user, "PUT", "/api/keys/me", keyRecord());
        const vaultId = await personalVaultId(user);
        assert.equal((await call(user, "PUT", `/api/vaults/${vaultId}/credentials/${randomUUID()}`, sealed())).json().code, "VAULT_NOT_READY");
    });
    it("create, read, update with optimistic concurrency, and delete", async () => {
        const { user, vaultId } = await readyUser("c1");
        const id = randomUUID();
        const body = sealed();
        const created = await call(user, "PUT", `/api/vaults/${vaultId}/credentials/${id}`, body);
        assert.equal(created.statusCode, 201);
        assert.equal(created.json().credential.recordVersion, 1);
        assert.equal(created.json().credential.ciphertext, body.ciphertext);
        assert.equal((await call(user, "PUT", `/api/vaults/${vaultId}/credentials/${id}`, sealed())).json().code, "ID_CONFLICT");

        const next = sealed();
        const updated = await call(user, "PATCH", `/api/vaults/${vaultId}/credentials/${id}`, { baseRecordVersion: 1, ...next });
        assert.equal(updated.statusCode, 200);
        assert.equal(updated.json().credential.recordVersion, 2);
        const stale = await call(user, "PATCH", `/api/vaults/${vaultId}/credentials/${id}`, { baseRecordVersion: 1, ...sealed() });
        assert.equal(stale.statusCode, 409);
        assert.equal(stale.json().code, "VERSION_CONFLICT");
        // The stale write changed nothing.
        const read = await call(user, "GET", `/api/vaults/${vaultId}/credentials/${id}`);
        assert.equal(read.json().credential.ciphertext, next.ciphertext);
        assert.equal((await call(user, "GET", `/api/vaults/${vaultId}/credentials`)).json().credentials.length, 1);

        assert.equal((await call(user, "DELETE", `/api/vaults/${vaultId}/credentials/${id}?baseRecordVersion=1`)).statusCode, 409);
        assert.equal((await call(user, "DELETE", `/api/vaults/${vaultId}/credentials/${id}?baseRecordVersion=2`)).statusCode, 204);
        assert.equal((await call(user, "GET", `/api/vaults/${vaultId}/credentials/${id}`)).statusCode, 404);
    });
    it("validate key version, encryption version, nonce and size", async () => {
        const { user, vaultId } = await readyUser("c2");
        const put = (b: unknown) => call(user, "PUT", `/api/vaults/${vaultId}/credentials/${randomUUID()}`, b);
        assert.equal((await put(sealed({ keyVersion: 2 }))).json().code, "KEY_VERSION_MISMATCH");
        assert.equal((await put(sealed({ encryptionVersion: 2 }))).statusCode, 400);
        assert.equal((await put(sealed({ nonce: b64(16) }))).statusCode, 400);
        assert.equal((await put(sealed({ ciphertext: b64(8) }))).statusCode, 400);
        assert.equal((await put(sealed({ ciphertext: b64(256 * 1024 + 1) }))).statusCode, 400);
        assert.equal((await put({ ...sealed(), plaintext: "x" })).statusCode, 400);
        assert.equal((await call(user, "PUT", `/api/vaults/${vaultId}/credentials/not-a-uuid`, sealed())).statusCode, 400);
        assert.equal((await call(user, "PUT", `/api/vaults/${vaultId}/credentials/${randomUUID()}`, sealed(), false)).statusCode, 403);
    });
    it("enforce roles on a shared project and hide it from non-members", async () => {
        const { user: owner } = await readyUser("c3");
        const project = (await call(owner, "POST", "/api/vaults", { name: "Shared" })).json().vault.id as string;
        assert.equal((await call(owner, "PUT", `/api/vaults/${project}/envelope/me`, envelope())).statusCode, 201);
        const editor = await register("c4");
        const viewer = await register("c5");
        const stranger = await register("c6");
        await addMember(project, editor, "editor");
        await addMember(project, viewer, "viewer");
        const id = randomUUID();
        assert.equal((await call(editor, "PUT", `/api/vaults/${project}/credentials/${id}`, sealed())).statusCode, 201);
        assert.equal((await call(viewer, "GET", `/api/vaults/${project}/credentials`)).json().credentials.length, 1);
        assert.equal((await call(viewer, "PUT", `/api/vaults/${project}/credentials/${randomUUID()}`, sealed())).statusCode, 403);
        assert.equal((await call(viewer, "PATCH", `/api/vaults/${project}/credentials/${id}`, { baseRecordVersion: 1, ...sealed() })).statusCode, 403);
        assert.equal((await call(viewer, "DELETE", `/api/vaults/${project}/credentials/${id}?baseRecordVersion=1`)).statusCode, 403);
        assert.equal((await call(stranger, "GET", `/api/vaults/${project}/credentials`)).statusCode, 404);
        assert.equal((await call(stranger, "GET", `/api/vaults/${project}/credentials/${id}`)).statusCode, 404);
        assert.equal((await call(stranger, "PUT", `/api/vaults/${project}/credentials/${randomUUID()}`, sealed())).statusCode, 404);
        // A credential id cannot be read through a different vault.
        const other = (await call(owner, "POST", "/api/vaults", { name: "Other" })).json().vault.id as string;
        assert.equal((await call(owner, "GET", `/api/vaults/${other}/credentials/${id}`)).statusCode, 404);
        // Removing a member takes effect on the next request.
        await pool.execute("UPDATE vault_members SET status = 'removed', removed_at = CURRENT_TIMESTAMP(3) WHERE vault_id = ? AND user_id = ?", [project, editor.userId]);
        assert.equal((await call(editor, "GET", `/api/vaults/${project}/credentials`)).statusCode, 404);
    });
    it("block writes while key rotation is required, but allow reads", async () => {
        const { user, vaultId } = await readyUser("c7");
        const id = randomUUID();
        await call(user, "PUT", `/api/vaults/${vaultId}/credentials/${id}`, sealed());
        await pool.execute("UPDATE vault_spaces SET rotation_required = 1 WHERE id = ?", [vaultId]);
        assert.equal((await call(user, "PUT", `/api/vaults/${vaultId}/credentials/${randomUUID()}`, sealed())).json().code, "ROTATION_REQUIRED");
        assert.equal((await call(user, "PATCH", `/api/vaults/${vaultId}/credentials/${id}`, { baseRecordVersion: 1, ...sealed() })).json().code, "ROTATION_REQUIRED");
        assert.equal((await call(user, "GET", `/api/vaults/${vaultId}/credentials`)).statusCode, 200);
    });
    it("write audit rows without any ciphertext or key material", async () => {
        const { user, vaultId } = await readyUser("c8");
        const id = randomUUID();
        const body = sealed();
        await call(user, "PUT", `/api/vaults/${vaultId}/credentials/${id}`, body);
        await call(user, "PATCH", `/api/vaults/${vaultId}/credentials/${id}`, { baseRecordVersion: 1, ...sealed() });
        await call(user, "DELETE", `/api/vaults/${vaultId}/credentials/${id}?baseRecordVersion=2`);
        const [rows] = await pool.execute<RowDataPacket[]>("SELECT action, metadata FROM audit_logs WHERE vault_id = ? AND resource_id = ? ORDER BY id", [vaultId, id]);
        assert.deepEqual(rows.map((r) => r.action), ["credential.created", "credential.updated", "credential.deleted"]);
        assert.ok(!JSON.stringify(rows).includes(body.ciphertext));
        assert.ok(!JSON.stringify(rows).includes(body.nonce));
    });
});
