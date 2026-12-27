import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { Pool } from "mysql2/promise";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";

// Uses a different email prefix than api.test.ts so the two files can run in parallel against one database.
const config: AppConfig = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    DB_NAME: process.env.TEST_DB_NAME || "password_manager_test",
    AUTH_RATE_LIMIT_MAX: "10000",
    COOKIE_SECURE: "false",
});

const runId = randomUUID().slice(0, 8);
const PREFIX = "v2-%@example.test";
const CSRF = { "x-pm-client": "1" };

let app: FastifyInstance;
let pool: Pool;

function cookieOf(response: LightMyRequestResponse): string {
    const header = response.headers["set-cookie"];
    const raw = Array.isArray(header) ? header[0] : header;
    assert.ok(raw);
    return raw.split(";")[0];
}

async function register(name: string) {
    const response = await app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { email: `v2-${runId}-${name}@example.test`, authKey: randomBytes(32).toString("hex") },
    });
    assert.equal(response.statusCode, 201);
    return { cookie: cookieOf(response), userId: response.json().user.id as number };
}

type User = Awaited<ReturnType<typeof register>>;

const call = (user: User, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown, withCsrf = true) =>
    app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: user.cookie, ...(withCsrf ? CSRF : {}) } });

async function createProject(user: User, name = "Servers") {
    const response = await call(user, "POST", "/api/vaults", { name, description: "prod" });
    assert.equal(response.statusCode, 201);
    return response.json().vault as { id: string; rowVersion: number; name: string };
}

async function addMember(vaultId: string, user: User, role: string, status = "active") {
    const ownerFlag = role === "owner" && status === "active" ? 1 : null;
    await pool.execute("INSERT INTO vault_members (vault_id, user_id, role, status, joined_at, owner_flag) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP(3), ?)", [
        vaultId,
        user.userId,
        role,
        status,
        ownerFlag,
    ]);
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

describe("migrations", () => {
    it("are idempotent and keep checksums for applied files", async () => {
        const second = await migrate(config);
        assert.deepEqual(second, []);
        const [rows] = await pool.query<Array<{ n: number }> & import("mysql2/promise").RowDataPacket[]>(
            "SELECT COUNT(*) AS n FROM schema_migrations WHERE checksum IS NULL"
        );
        assert.equal(Number(rows[0].n), 0);
    });
});

describe("personal vault", () => {
    it("is created automatically for a new user and is listed as personal, not as a project", async () => {
        const user = await register("personal");
        const all = await call(user, "GET", "/api/vaults");
        assert.equal(all.statusCode, 200);
        assert.equal(all.json().vaults.length, 1);
        assert.equal(all.json().vaults[0].type, "personal");
        assert.equal(all.json().vaults[0].role, "owner");

        const projects = await call(user, "GET", "/api/vaults?type=project");
        assert.deepEqual(projects.json().vaults, []);
    });

    it("cannot have a second personal vault (database constraint)", async () => {
        const user = await register("personal-unique");
        await assert.rejects(
            pool.execute("INSERT INTO vault_spaces (id, type, name, owner_id, personal_flag) VALUES (?, 'personal', 'dup', ?, 1)", [randomUUID(), user.userId])
        );
    });

    it("cannot be renamed or deleted, even by its owner", async () => {
        const user = await register("personal-guard");
        const personal = (await call(user, "GET", "/api/vaults")).json().vaults[0];
        const rename = await call(user, "PATCH", `/api/vaults/${personal.id}`, { baseRowVersion: personal.rowVersion, name: "x" });
        assert.equal(rename.statusCode, 403);
        const remove = await call(user, "DELETE", `/api/vaults/${personal.id}`, { confirmName: personal.name });
        assert.equal(remove.statusCode, 403);
    });

    it("is invisible to other users (404, same as a vault that does not exist)", async () => {
        const owner = await register("personal-owner");
        const other = await register("personal-other");
        const personal = (await call(owner, "GET", "/api/vaults")).json().vaults[0];
        const peek = await call(other, "GET", `/api/vaults/${personal.id}`);
        const missing = await call(other, "GET", `/api/vaults/${randomUUID()}`);
        assert.equal(peek.statusCode, 404);
        assert.equal(missing.statusCode, 404);
        assert.deepEqual(peek.json(), missing.json());
    });
});

describe("projects", () => {
    it("create, list as owned, read detail with permissions", async () => {
        const user = await register("proj-create");
        const project = await createProject(user, "  Billing  ");
        assert.equal(project.name, "Billing");

        const owned = await call(user, "GET", "/api/vaults?relation=owned");
        assert.equal(owned.json().vaults.length, 1);
        const shared = await call(user, "GET", "/api/vaults?relation=shared");
        assert.equal(shared.json().vaults.length, 0);

        const detail = await call(user, "GET", `/api/vaults/${project.id}`);
        assert.equal(detail.statusCode, 200);
        assert.equal(detail.json().role, "owner");
        assert.ok(detail.json().permissions.includes("vault:delete"));
    });

    it("rejects blank names, unknown fields and bad ids", async () => {
        const user = await register("proj-validate");
        assert.equal((await call(user, "POST", "/api/vaults", { name: "   " })).statusCode, 400);
        assert.equal((await call(user, "POST", "/api/vaults", { name: "ok", type: "personal" })).statusCode, 400);
        assert.equal((await call(user, "GET", "/api/vaults/not-a-uuid")).statusCode, 400);
    });

    it("requires authentication and the CSRF header", async () => {
        const user = await register("proj-auth");
        const anonymous = await app.inject({ method: "GET", url: "/api/vaults" });
        assert.equal(anonymous.statusCode, 401);
        const noHeader = await call(user, "POST", "/api/vaults", { name: "x" }, false);
        assert.equal(noHeader.statusCode, 403);
        assert.equal(noHeader.json().code, "CSRF_REJECTED");
    });

    it("rename uses optimistic concurrency", async () => {
        const user = await register("proj-rename");
        const project = await createProject(user);
        const ok = await call(user, "PATCH", `/api/vaults/${project.id}`, { baseRowVersion: project.rowVersion, name: "Renamed" });
        assert.equal(ok.statusCode, 200);
        assert.equal(ok.json().vault.name, "Renamed");
        assert.equal(ok.json().vault.rowVersion, project.rowVersion + 1);

        const stale = await call(user, "PATCH", `/api/vaults/${project.id}`, { baseRowVersion: project.rowVersion, name: "Stale" });
        assert.equal(stale.statusCode, 409);
        assert.equal(stale.json().code, "VERSION_CONFLICT");
    });

    it("delete requires the exact name, then hides the project from everyone", async () => {
        const owner = await register("proj-delete");
        const project = await createProject(owner, "Old");
        const wrong = await call(owner, "DELETE", `/api/vaults/${project.id}`, { confirmName: "nope" });
        assert.equal(wrong.statusCode, 400);

        const removed = await call(owner, "DELETE", `/api/vaults/${project.id}`, { confirmName: "Old" });
        assert.equal(removed.statusCode, 204);
        assert.equal((await call(owner, "GET", `/api/vaults/${project.id}`)).statusCode, 404);
        assert.equal((await call(owner, "GET", "/api/vaults?type=project")).json().vaults.length, 0);
        const [rows] = await pool.query<import("mysql2/promise").RowDataPacket[]>("SELECT status FROM vault_spaces WHERE id = ?", [project.id]);
        assert.equal(rows[0].status, "deleted");
    });
});

describe("authorization (role x operation, enforced by the backend)", () => {
    it("owner, editor and viewer see the project; a non-member and an awaiting-key member do not", async () => {
        const owner = await register("authz-owner");
        const editor = await register("authz-editor");
        const viewer = await register("authz-viewer");
        const stranger = await register("authz-stranger");
        const pending = await register("authz-pending");
        const project = await createProject(owner);
        await addMember(project.id, editor, "editor");
        await addMember(project.id, viewer, "viewer");
        await addMember(project.id, pending, "editor", "awaiting_key");

        for (const user of [owner, editor, viewer]) assert.equal((await call(user, "GET", `/api/vaults/${project.id}`)).statusCode, 200);
        for (const user of [stranger, pending]) assert.equal((await call(user, "GET", `/api/vaults/${project.id}`)).statusCode, 404);

        assert.equal((await call(editor, "GET", "/api/vaults?relation=shared")).json().vaults.length, 1);
        assert.equal((await call(pending, "GET", "/api/vaults?relation=shared")).json().vaults.length, 0);
    });

    it("editor and viewer cannot rename or delete the project", async () => {
        const owner = await register("authz2-owner");
        const editor = await register("authz2-editor");
        const viewer = await register("authz2-viewer");
        const project = await createProject(owner, "Locked");
        await addMember(project.id, editor, "editor");
        await addMember(project.id, viewer, "viewer");

        for (const user of [editor, viewer]) {
            const rename = await call(user, "PATCH", `/api/vaults/${project.id}`, { baseRowVersion: project.rowVersion, name: "Hacked" });
            assert.equal(rename.statusCode, 403);
            const remove = await call(user, "DELETE", `/api/vaults/${project.id}`, { confirmName: "Locked" });
            assert.equal(remove.statusCode, 403);
        }
        assert.equal((await call(owner, "GET", `/api/vaults/${project.id}`)).json().vault.name, "Locked");
    });

    it("a removed member loses access immediately", async () => {
        const owner = await register("authz3-owner");
        const member = await register("authz3-member");
        const project = await createProject(owner);
        await addMember(project.id, member, "viewer");
        assert.equal((await call(member, "GET", `/api/vaults/${project.id}`)).statusCode, 200);
        await pool.execute("UPDATE vault_members SET status = 'removed', removed_at = CURRENT_TIMESTAMP(3) WHERE vault_id = ? AND user_id = ?", [project.id, member.userId]);
        assert.equal((await call(member, "GET", `/api/vaults/${project.id}`)).statusCode, 404);
    });

    it("a vault can have only one active owner (database constraint)", async () => {
        const owner = await register("authz4-owner");
        const second = await register("authz4-second");
        const project = await createProject(owner);
        await assert.rejects(addMember(project.id, second, "owner"));
    });
});

describe("audit log", () => {
    it("records project lifecycle events without secrets", async () => {
        const user = await register("audit");
        const project = await createProject(user, "Audited");
        await call(user, "PATCH", `/api/vaults/${project.id}`, { baseRowVersion: project.rowVersion, name: "Audited2" });
        await call(user, "DELETE", `/api/vaults/${project.id}`, { confirmName: "Audited2" });
        const [rows] = await pool.query<import("mysql2/promise").RowDataPacket[]>("SELECT action, metadata FROM audit_logs WHERE vault_id = ? ORDER BY id", [project.id]);
        assert.deepEqual(
            rows.map((row) => row.action),
            ["vault.created", "vault.updated", "vault.deleted"]
        );
        assert.ok(rows.every((row) => !JSON.stringify(row.metadata ?? "").match(/password|ciphertext|authKey/i)));
    });
});
