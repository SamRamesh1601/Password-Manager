import { randomBytes, randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { AppConfig } from "./config.js";
import { HttpError as CodedHttpError } from "./authz/authorize.js";
import { createPool } from "./db/pool.js";
import { withTransaction } from "./db/tx.js";
import { registerCryptoRoutes } from "./routes/crypto.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { registerVaultRoutes } from "./routes/vaults.js";
import { writeAudit } from "./services/audit.js";
import { createPersonalVault } from "./services/vaults.js";
import { generateSessionToken, hashAuthKey, hashSessionToken, verifyAuthKey } from "./security.js";
import type { AuthUser, EncryptedVaultEnvelope } from "./types.js";

export const SESSION_COOKIE = "pm_session";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_VAULT_BODY_BYTES = 10 * 1024 * 1024;
const MAX_CIPHERTEXT_LENGTH = 8_000_000;

const authBodySchema = {
    type: "object",
    additionalProperties: false,
    required: ["email", "authKey"],
    properties: {
        email: { type: "string", minLength: 3, maxLength: 254 },
        authKey: { type: "string", pattern: "^[0-9a-f]{64}$" },
    },
} as const;

const vaultEnvelopeSchema = {
    type: "object",
    additionalProperties: false,
    required: ["format", "version", "kdf", "iterations", "salt", "iv", "ciphertext"],
    properties: {
        format: { const: "personal-password-manager" },
        version: { const: 1 },
        kdf: { const: "PBKDF2-SHA-256" },
        iterations: { type: "integer", minimum: 100_000, maximum: 2_000_000 },
        salt: { type: "string", minLength: 1, maxLength: 64 },
        iv: { type: "string", minLength: 1, maxLength: 64 },
        ciphertext: { type: "string", minLength: 1, maxLength: MAX_CIPHERTEXT_LENGTH },
    },
} as const;

const putVaultBodySchema = {
    type: "object",
    additionalProperties: false,
    required: ["vault"],
    properties: {
        vault: vaultEnvelopeSchema,
    },
} as const;

type AuthBody = { email: string; authKey: string };
type PutVaultBody = { vault: EncryptedVaultEnvelope };

type HttpError = Error & { statusCode: number };

function httpError(statusCode: number, message: string): HttpError {
    const error = new Error(message) as HttpError;
    error.statusCode = statusCode;
    return error;
}

function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}

function isDuplicateEntry(error: unknown): boolean {
    return typeof error === "object" && error !== null && (error as { code?: string }).code === "ER_DUP_ENTRY";
}

function parseStoredEnvelope(value: unknown): EncryptedVaultEnvelope {
    return (typeof value === "string" ? JSON.parse(value) : value) as EncryptedVaultEnvelope;
}

export type BuildAppOptions = {
    /** Reuse an existing pool instead of creating one from config.db. */
    pool?: Pool;
};

export type BuiltApp = {
    app: FastifyInstance;
    pool: Pool;
};

export async function buildApp(config: AppConfig, options: BuildAppOptions = {}): Promise<BuiltApp> {
    const ownsPool = !options.pool;
    const pool = options.pool ?? createPool(config.db);

    const app = Fastify({
        logger: config.nodeEnv === "test" ? false : { level: config.nodeEnv === "production" ? "info" : "debug" },
        bodyLimit: MAX_VAULT_BODY_BYTES,
        trustProxy: true,
        ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    });

    // Must be set before any plugin is registered: routes bind the error handler that exists when they are added.
    app.setErrorHandler((error: Error & { statusCode?: number; code?: string; validation?: unknown }, request, reply) => {
        if (error.validation) {
            return reply.code(400).send({ error: `Invalid request: ${error.message}` });
        }
        if (error.statusCode === 413 || error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
            return reply.code(413).send({ error: "Request body is too large." });
        }
        if (error.statusCode === 400 && error.code?.startsWith("FST_ERR_CTP")) {
            return reply.code(400).send({ error: "Invalid request body." });
        }

        if (error instanceof CodedHttpError) {
            return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }

        const statusCode =
            typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
        if (statusCode >= 500) {
            request.log.error({ err: error }, "Unhandled request error");
        }
        return reply.code(statusCode).send({ error: statusCode >= 500 ? "Internal server error." : error.message });
    });

    await app.register(cookie);
    await app.register(rateLimit, { global: false });

    app.decorateRequest("user", null);

    // Used to keep login timing similar for unknown and known email addresses.
    const dummyAuthHash = await hashAuthKey(randomBytes(32).toString("hex"));

    const cookieOptions = {
        path: "/",
        httpOnly: true,
        sameSite: "lax" as const,
        secure: config.cookieSecure,
    };

    async function createSession(userId: number, reply: FastifyReply, userAgent?: string): Promise<void> {
        const token = generateSessionToken();
        const expiresAt = new Date(Date.now() + config.sessionTtlDays * 86_400_000);
        await pool.execute("INSERT INTO sessions (user_id, token_hash, expires_at, user_agent, last_seen_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP(3))", [
            userId,
            hashSessionToken(token),
            expiresAt,
            userAgent ? userAgent.slice(0, 255) : null,
        ]);
        reply.setCookie(SESSION_COOKIE, token, {
            ...cookieOptions,
            maxAge: config.sessionTtlDays * 86_400,
        });
    }

    async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<void> {
        const token = request.cookies[SESSION_COOKIE];
        if (!token) {
            throw httpError(401, "Authentication required.");
        }

        const tokenHash = hashSessionToken(token);
        const [rows] = await pool.execute<RowDataPacket[]>(
            `SELECT u.id, u.email, s.id AS session_id, s.expires_at
             FROM sessions s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ?
             LIMIT 1`,
            [tokenHash]
        );
        const row = rows[0];
        if (!row) {
            reply.clearCookie(SESSION_COOKIE, cookieOptions);
            throw httpError(401, "Session expired. Please sign in again.");
        }

        const expiresAt = new Date(row.expires_at as Date | string);
        if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
            await pool.execute("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
            reply.clearCookie(SESSION_COOKIE, cookieOptions);
            throw httpError(401, "Session expired. Please sign in again.");
        }

        request.user = { id: Number(row.id), email: String(row.email) };

        // Keep "last seen" roughly current without writing on every request.
        await pool.execute(
            "UPDATE sessions SET last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < CURRENT_TIMESTAMP(3) - INTERVAL 5 MINUTE)",
            [Number(row.session_id)]
        );
    }

    app.get("/api/health", async () => {
        await pool.query("SELECT 1");
        return { status: "ok" };
    });

    app.post<{ Body: AuthBody }>(
        "/api/auth/register",
        {
            config: { rateLimit: { max: config.authRateLimitMax, timeWindow: "1 minute" } },
            schema: { body: authBodySchema },
        },
        async (request, reply) => {
            const email = normalizeEmail(request.body.email);
            if (!EMAIL_PATTERN.test(email)) {
                throw httpError(400, "Enter a valid email address.");
            }

            const [existing] = await pool.execute<RowDataPacket[]>("SELECT id FROM users WHERE email = ? LIMIT 1", [email]);
            if (existing.length > 0) {
                throw httpError(409, "An account with this email already exists.");
            }

            const authHash = await hashAuthKey(request.body.authKey);
            let userId: number;
            try {
                userId = await withTransaction(pool, async (connection) => {
                    const [result] = await connection.execute<ResultSetHeader>(
                        "INSERT INTO users (email, auth_hash, public_id) VALUES (?, ?, ?)",
                        [email, authHash, randomUUID()]
                    );
                    const newUserId = Number(result.insertId);
                    await createPersonalVault(connection, newUserId);
                    await writeAudit(connection, { vaultId: null, actorId: newUserId, action: "user.registered", resourceType: "user", resourceId: String(newUserId) });
                    return newUserId;
                });
            } catch (error) {
                if (isDuplicateEntry(error)) {
                    throw httpError(409, "An account with this email already exists.");
                }
                throw error;
            }

            await createSession(userId, reply, request.headers["user-agent"]);
            const user: AuthUser = { id: userId, email };
            return reply.code(201).send({ user });
        }
    );

    app.post<{ Body: AuthBody }>(
        "/api/auth/login",
        {
            config: { rateLimit: { max: config.authRateLimitMax, timeWindow: "1 minute" } },
            schema: { body: authBodySchema },
        },
        async (request, reply) => {
            const email = normalizeEmail(request.body.email);
            if (!EMAIL_PATTERN.test(email)) {
                throw httpError(400, "Enter a valid email address.");
            }

            const [rows] = await pool.execute<RowDataPacket[]>(
                "SELECT id, email, auth_hash FROM users WHERE email = ? LIMIT 1",
                [email]
            );
            const row = rows[0];
            const storedHash = row ? String(row.auth_hash) : dummyAuthHash;
            const valid = await verifyAuthKey(request.body.authKey, storedHash);
            if (!row || !valid) {
                throw httpError(401, "Invalid email or password.");
            }

            await pool.execute("DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP(3)").catch(() => undefined);
            const user: AuthUser = { id: Number(row.id), email: String(row.email) };
            await createSession(user.id, reply, request.headers["user-agent"]);
            return { user };
        }
    );

    app.post("/api/auth/logout", async (request, reply) => {
        const token = request.cookies[SESSION_COOKIE];
        if (token) {
            await pool.execute("DELETE FROM sessions WHERE token_hash = ?", [hashSessionToken(token)]);
        }
        reply.clearCookie(SESSION_COOKIE, cookieOptions);
        return reply.code(204).send();
    });

    app.get("/api/auth/me", { preHandler: requireUser }, async (request) => {
        return { user: request.user };
    });

    app.get("/api/vault", { preHandler: requireUser }, async (request) => {
        const user = request.user!;
        const [rows] = await pool.execute<RowDataPacket[]>("SELECT envelope FROM vaults WHERE user_id = ? LIMIT 1", [user.id]);
        const row = rows[0];
        if (!row) return { vault: null };
        return { vault: parseStoredEnvelope(row.envelope) };
    });

    app.put<{ Body: PutVaultBody }>(
        "/api/vault",
        {
            preHandler: requireUser,
            bodyLimit: MAX_VAULT_BODY_BYTES,
            schema: { body: putVaultBodySchema },
        },
        async (request) => {
            const user = request.user!;
            const envelopeJson = JSON.stringify(request.body.vault);
            await pool.execute(
                `INSERT INTO vaults (user_id, envelope) VALUES (?, ?) AS new
                 ON DUPLICATE KEY UPDATE envelope = new.envelope, updated_at = CURRENT_TIMESTAMP(3)`,
                [user.id, envelopeJson]
            );
            return { ok: true };
        }
    );

    await registerVaultRoutes(app, { pool, requireUser });
    await registerCryptoRoutes(app, { pool, requireUser });
    await registerSessionRoutes(app, { pool, requireUser, sessionCookieName: SESSION_COOKIE });

    app.setNotFoundHandler((_request, reply) => {
        return reply.code(404).send({ error: "Not found." });
    });

    if (ownsPool) {
        app.addHook("onClose", async () => {
            await pool.end();
        });
    }

    return { app, pool };
}
