import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "mysql2/promise";
import { csrfGuard } from "./csrf.js";
import { createCredential, deleteCredential, getCredential, getMyEnvelope, initializeVaultCrypto, listCredentials, updateCredential, type CredentialInput, type EnvelopeInput } from "../services/credentials.js";
import { createMyKeys, getMyKeys, type KeyRecordInput } from "../services/keys.js";

const UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";
const B64 = (max: number) => ({ type: "string", minLength: 4, maxLength: max, pattern: "^[A-Za-z0-9+/]+={0,2}$" }) as const;

const vaultParams = { type: "object", additionalProperties: false, required: ["vaultId"], properties: { vaultId: { type: "string", pattern: UUID } } } as const;
const credParams = {
    type: "object",
    additionalProperties: false,
    required: ["vaultId", "credentialId"],
    properties: { vaultId: { type: "string", pattern: UUID }, credentialId: { type: "string", pattern: UUID } },
} as const;

const keysBody = {
    type: "object",
    additionalProperties: false,
    required: ["algorithm", "publicKey", "encryptedPrivateKey", "privateKeyNonce", "kdf", "kdfIterations", "kdfSalt", "encryptionVersion"],
    properties: {
        algorithm: { type: "string", maxLength: 32 },
        publicKey: B64(200),
        encryptedPrivateKey: B64(1000),
        privateKeyNonce: B64(32),
        kdf: { type: "string", maxLength: 32 },
        kdfIterations: { type: "integer", minimum: 1, maximum: 10_000_000 },
        kdfSalt: B64(64),
        encryptionVersion: { type: "integer", minimum: 1, maximum: 65535 },
    },
} as const;

const ciphertextProps = {
    nonce: B64(32),
    ciphertext: B64(Math.ceil((256 * 1024 * 4) / 3) + 8),
    keyVersion: { type: "integer", minimum: 1 },
    encryptionVersion: { type: "integer", minimum: 1, maximum: 65535 },
} as const;
const createBody = { type: "object", additionalProperties: false, required: ["nonce", "ciphertext", "keyVersion", "encryptionVersion"], properties: ciphertextProps } as const;
const updateBody = {
    type: "object",
    additionalProperties: false,
    required: ["baseRecordVersion", "nonce", "ciphertext", "keyVersion", "encryptionVersion"],
    properties: { baseRecordVersion: { type: "integer", minimum: 1 }, ...ciphertextProps },
} as const;
const deleteQuery = { type: "object", additionalProperties: false, required: ["baseRecordVersion"], properties: { baseRecordVersion: { type: "string", pattern: "^[1-9][0-9]{0,15}$" } } } as const;
const envelopeBody = {
    type: "object",
    additionalProperties: false,
    required: ["encapsulatedKey", "wrappedKey", "encryptionVersion"],
    properties: { encapsulatedKey: B64(200), wrappedKey: B64(200), encryptionVersion: { type: "integer", minimum: 1, maximum: 65535 } },
} as const;

type Deps = { pool: Pool; requireUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void> };

export async function registerCryptoRoutes(app: FastifyInstance, { pool, requireUser }: Deps): Promise<void> {
    await app.register(async (scope) => {
        scope.addHook("onRequest", csrfGuard);
        scope.addHook("onSend", async (_request, reply) => {
            reply.header("Cache-Control", "no-store");
        });

        scope.get("/api/keys/me", { preHandler: requireUser }, async (request) => ({ keys: await getMyKeys(pool, request.user!.id) }));

        scope.put<{ Body: KeyRecordInput }>("/api/keys/me", { preHandler: requireUser, schema: { body: keysBody } }, async (request, reply) => {
            const keys = await createMyKeys(pool, request.user!.id, request.body);
            return reply.code(201).send({ keys });
        });

        scope.get<{ Params: { vaultId: string } }>("/api/vaults/:vaultId/envelope/me", { preHandler: requireUser, schema: { params: vaultParams } }, async (request) => ({
            envelope: await getMyEnvelope(pool, request.user!.id, request.params.vaultId.toLowerCase()),
        }));

        scope.put<{ Params: { vaultId: string }; Body: EnvelopeInput }>(
            "/api/vaults/:vaultId/envelope/me",
            { preHandler: requireUser, schema: { params: vaultParams, body: envelopeBody } },
            async (request, reply) => {
                const envelope = await initializeVaultCrypto(pool, request.user!.id, request.params.vaultId.toLowerCase(), request.body);
                return reply.code(201).send({ envelope });
            }
        );

        scope.get<{ Params: { vaultId: string } }>("/api/vaults/:vaultId/credentials", { preHandler: requireUser, schema: { params: vaultParams } }, async (request) => ({
            credentials: await listCredentials(pool, request.user!.id, request.params.vaultId.toLowerCase()),
        }));

        scope.get<{ Params: { vaultId: string; credentialId: string } }>(
            "/api/vaults/:vaultId/credentials/:credentialId",
            { preHandler: requireUser, schema: { params: credParams } },
            async (request) => ({
                credential: await getCredential(pool, request.user!.id, request.params.vaultId.toLowerCase(), request.params.credentialId.toLowerCase()),
            })
        );

        scope.put<{ Params: { vaultId: string; credentialId: string }; Body: CredentialInput }>(
            "/api/vaults/:vaultId/credentials/:credentialId",
            { preHandler: requireUser, schema: { params: credParams, body: createBody } },
            async (request, reply) => {
                const credential = await createCredential(pool, request.user!.id, request.params.vaultId.toLowerCase(), request.params.credentialId.toLowerCase(), request.body);
                return reply.code(201).send({ credential });
            }
        );

        scope.patch<{ Params: { vaultId: string; credentialId: string }; Body: CredentialInput & { baseRecordVersion: number } }>(
            "/api/vaults/:vaultId/credentials/:credentialId",
            { preHandler: requireUser, schema: { params: credParams, body: updateBody } },
            async (request) => ({
                credential: await updateCredential(pool, request.user!.id, request.params.vaultId.toLowerCase(), request.params.credentialId.toLowerCase(), request.body.baseRecordVersion, request.body),
            })
        );

        scope.delete<{ Params: { vaultId: string; credentialId: string }; Querystring: { baseRecordVersion: string } }>(
            "/api/vaults/:vaultId/credentials/:credentialId",
            { preHandler: requireUser, schema: { params: credParams, querystring: deleteQuery } },
            async (request, reply) => {
                await deleteCredential(pool, request.user!.id, request.params.vaultId.toLowerCase(), request.params.credentialId.toLowerCase(), Number(request.query.baseRecordVersion));
                return reply.code(204).send();
            }
        );
    });
}
