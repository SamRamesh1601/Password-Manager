import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { HttpError } from "../authz/authorize.js";
import { hashSessionToken } from "../security.js";
import { csrfGuard } from "./csrf.js";

type Deps = {
    pool: Pool;
    requireUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    sessionCookieName: string;
};

/** Short, human-readable device label; the raw user-agent string is never returned. */
export function describeUserAgent(userAgent: string | null): string {
    if (!userAgent) return "Unknown device";
    const browser = /Edg\//.test(userAgent)
        ? "Edge"
        : /Firefox\//.test(userAgent)
          ? "Firefox"
          : /Chrome\//.test(userAgent)
            ? "Chrome"
            : /Safari\//.test(userAgent)
              ? "Safari"
              : "Browser";
    const os = /Windows/.test(userAgent)
        ? "Windows"
        : /Android/.test(userAgent)
          ? "Android"
          : /iPhone|iPad|iOS/.test(userAgent)
            ? "iOS"
            : /Mac OS X/.test(userAgent)
              ? "macOS"
              : /Linux/.test(userAgent)
                ? "Linux"
                : "unknown OS";
    return `${browser} on ${os}`;
}

export async function registerSessionRoutes(app: FastifyInstance, { pool, requireUser, sessionCookieName }: Deps): Promise<void> {
    const currentHash = (request: FastifyRequest) => hashSessionToken(request.cookies[sessionCookieName] ?? "");

    await app.register(async (scope) => {
        scope.addHook("onRequest", csrfGuard);

        scope.get("/api/auth/sessions", { preHandler: requireUser }, async (request) => {
            const [rows] = await pool.execute<RowDataPacket[]>(
                `SELECT id, token_hash, user_agent, created_at, last_seen_at, expires_at
                 FROM sessions WHERE user_id = ? AND expires_at > CURRENT_TIMESTAMP(3)
                 ORDER BY created_at DESC`,
                [request.user!.id]
            );
            const mine = currentHash(request);
            return {
                sessions: rows.map((row) => ({
                    id: Number(row.id),
                    device: describeUserAgent(row.user_agent === null ? null : String(row.user_agent)),
                    current: String(row.token_hash) === mine,
                    createdAt: new Date(row.created_at as Date | string).toISOString(),
                    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at as Date | string).toISOString() : null,
                })),
            };
        });

        scope.post("/api/auth/sessions/revoke-others", { preHandler: requireUser }, async (request, reply) => {
            await pool.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", [request.user!.id, currentHash(request)]);
            return reply.code(204).send();
        });

        scope.delete<{ Params: { sessionId: string } }>(
            "/api/auth/sessions/:sessionId",
            {
                preHandler: requireUser,
                schema: {
                    params: {
                        type: "object",
                        additionalProperties: false,
                        required: ["sessionId"],
                        properties: { sessionId: { type: "string", pattern: "^[1-9][0-9]{0,15}$" } },
                    },
                },
            },
            async (request, reply) => {
                const sessionId = Number(request.params.sessionId);
                const [rows] = await pool.execute<RowDataPacket[]>("SELECT token_hash FROM sessions WHERE id = ? AND user_id = ? LIMIT 1", [
                    sessionId,
                    request.user!.id,
                ]);
                if (!rows[0]) throw new HttpError(404, "NOT_FOUND", "Not found.");
                if (String(rows[0].token_hash) === currentHash(request)) {
                    throw new HttpError(400, "CURRENT_SESSION", "Use Log out to end this session.");
                }
                await pool.execute<ResultSetHeader>("DELETE FROM sessions WHERE id = ? AND user_id = ?", [sessionId, request.user!.id]);
                return reply.code(204).send();
            }
        );
    });
}
