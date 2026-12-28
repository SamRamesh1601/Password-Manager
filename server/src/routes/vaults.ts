import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "mysql2/promise";
import { csrfGuard } from "./csrf.js";
import { createProject, deleteVault, getVaultDetail, listVaults, updateVault } from "../services/vaults.js";

const UUID_PATTERN = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

const vaultParams = {
    type: "object",
    additionalProperties: false,
    required: ["vaultId"],
    properties: { vaultId: { type: "string", pattern: UUID_PATTERN } },
} as const;

const createBody = {
    type: "object",
    additionalProperties: false,
    required: ["name"],
    properties: {
        name: { type: "string", minLength: 1, maxLength: 100 },
        description: { type: ["string", "null"], maxLength: 500 },
    },
} as const;

const patchBody = {
    type: "object",
    additionalProperties: false,
    required: ["baseRowVersion"],
    minProperties: 2,
    properties: {
        baseRowVersion: { type: "integer", minimum: 1 },
        name: { type: "string", minLength: 1, maxLength: 100 },
        description: { type: ["string", "null"], maxLength: 500 },
    },
} as const;

const deleteBody = {
    type: "object",
    additionalProperties: false,
    required: ["confirmName"],
    properties: { confirmName: { type: "string", minLength: 1, maxLength: 100 } },
} as const;

const listQuery = {
    type: "object",
    additionalProperties: false,
    properties: {
        type: { enum: ["personal", "project"] },
        relation: { enum: ["personal", "owned", "shared"] },
    },
} as const;

type Deps = {
    pool: Pool;
    requireUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
};

export async function registerVaultRoutes(app: FastifyInstance, { pool, requireUser }: Deps): Promise<void> {
    await app.register(async (scope) => {
        scope.addHook("onRequest", csrfGuard);

        scope.get<{ Querystring: { type?: string; relation?: string } }>(
            "/api/vaults",
            { preHandler: requireUser, schema: { querystring: listQuery } },
            async (request) => ({ vaults: await listVaults(pool, request.user!.id, request.query) })
        );

        scope.post<{ Body: { name: string; description?: string | null } }>(
            "/api/vaults",
            { preHandler: requireUser, schema: { body: createBody } },
            async (request, reply) => {
                const vault = await createProject(pool, request.user!.id, request.body);
                return reply.code(201).send({ vault });
            }
        );

        scope.get<{ Params: { vaultId: string } }>(
            "/api/vaults/:vaultId",
            { preHandler: requireUser, schema: { params: vaultParams } },
            async (request) => getVaultDetail(pool, request.user!.id, request.params.vaultId.toLowerCase())
        );

        scope.patch<{ Params: { vaultId: string }; Body: { baseRowVersion: number; name?: string; description?: string | null } }>(
            "/api/vaults/:vaultId",
            { preHandler: requireUser, schema: { params: vaultParams, body: patchBody } },
            async (request) => ({ vault: await updateVault(pool, request.user!.id, request.params.vaultId.toLowerCase(), request.body) })
        );

        scope.delete<{ Params: { vaultId: string }; Body: { confirmName: string } }>(
            "/api/vaults/:vaultId",
            { preHandler: requireUser, schema: { params: vaultParams, body: deleteBody } },
            async (request, reply) => {
                await deleteVault(pool, request.user!.id, request.params.vaultId.toLowerCase(), request.body.confirmName);
                return reply.code(204).send();
            }
        );
    });
}
