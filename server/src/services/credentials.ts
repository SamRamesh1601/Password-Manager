import type { Pool, RowDataPacket } from "mysql2/promise";
import { authorize, HttpError } from "../authz/authorize.js";
import { withTransaction } from "../db/tx.js";
import { writeAudit } from "./audit.js";
import { decodeBase64, toBase64 } from "./binary.js";
import { ENCRYPTION_VERSION } from "./keys.js";

export const MAX_CIPHERTEXT_BYTES = 256 * 1024;
export const MAX_ENVELOPE_FIELD_BYTES = 256;

export type CredentialInput = { nonce: string; ciphertext: string; keyVersion: number; encryptionVersion: number };

function present(r: RowDataPacket) {
    return {
        id: String(r.id),
        vaultId: String(r.vault_id),
        recordVersion: Number(r.record_version),
        keyVersion: Number(r.key_version),
        encryptionVersion: Number(r.encryption_version),
        nonce: toBase64(r.nonce),
        ciphertext: toBase64(r.ciphertext),
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
    };
}

function checkInput(input: CredentialInput, keyVersion: number) {
    if (input.encryptionVersion !== ENCRYPTION_VERSION) throw new HttpError(400, "UNSUPPORTED_VERSION", "Unsupported encryption version.");
    if (input.keyVersion !== keyVersion) throw new HttpError(409, "KEY_VERSION_MISMATCH", "The vault key has changed. Reload and try again.");
    return {
        nonce: decodeBase64(input.nonce, "nonce", { exact: 12 }),
        ciphertext: decodeBase64(input.ciphertext, "ciphertext", { min: 16, max: MAX_CIPHERTEXT_BYTES }),
    };
}

function requireWritable(access: { cryptoState: string; rotationRequired: boolean }) {
    if (access.cryptoState !== "ready") throw new HttpError(409, "VAULT_NOT_READY", "This vault has no encryption key yet.");
    if (access.rotationRequired) throw new HttpError(409, "ROTATION_REQUIRED", "The vault key must be rotated before changes are allowed.");
}

export async function listCredentials(pool: Pool, userId: number, vaultId: string) {
    await authorize(pool, userId, vaultId, "credential:read");
    const [rows] = await pool.execute<RowDataPacket[]>("SELECT * FROM vault_credentials WHERE vault_id = ? ORDER BY created_at, id", [vaultId]);
    return rows.map(present);
}

export async function getCredential(pool: Pool, userId: number, vaultId: string, credentialId: string) {
    await authorize(pool, userId, vaultId, "credential:read");
    const [rows] = await pool.execute<RowDataPacket[]>("SELECT * FROM vault_credentials WHERE vault_id = ? AND id = ?", [vaultId, credentialId]);
    if (!rows[0]) throw new HttpError(404, "NOT_FOUND", "Not found.");
    return present(rows[0]);
}

/** Client-chosen UUID; the client encrypted with record_version = 1 in the AAD. */
export async function createCredential(pool: Pool, userId: number, vaultId: string, credentialId: string, input: CredentialInput) {
    await withTransaction(pool, async (connection) => {
        const access = await authorize(connection, userId, vaultId, "credential:create", { forUpdate: true });
        requireWritable(access);
        const { nonce, ciphertext } = checkInput(input, access.keyVersion);
        const [existing] = await connection.execute<RowDataPacket[]>("SELECT id FROM vault_credentials WHERE id = ? FOR UPDATE", [credentialId]);
        if (existing.length > 0) throw new HttpError(409, "ID_CONFLICT", "A credential with this id already exists.");
        await connection.execute(
            `INSERT INTO vault_credentials (id, vault_id, record_version, key_version, encryption_version, nonce, ciphertext, created_by, updated_by)
             VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`,
            [credentialId, vaultId, input.keyVersion, input.encryptionVersion, nonce, ciphertext, userId, userId]
        );
        await writeAudit(connection, { vaultId, actorId: userId, action: "credential.created", resourceType: "credential", resourceId: credentialId, metadata: { recordVersion: 1, keyVersion: input.keyVersion } });
    });
    return getCredential(pool, userId, vaultId, credentialId);
}

/** The client encrypted with record_version = baseRecordVersion + 1 in the AAD; the server enforces that exact increment. */
export async function updateCredential(pool: Pool, userId: number, vaultId: string, credentialId: string, baseRecordVersion: number, input: CredentialInput) {
    await withTransaction(pool, async (connection) => {
        const access = await authorize(connection, userId, vaultId, "credential:update", { forUpdate: true });
        requireWritable(access);
        const { nonce, ciphertext } = checkInput(input, access.keyVersion);
        const [rows] = await connection.execute<RowDataPacket[]>("SELECT record_version FROM vault_credentials WHERE id = ? AND vault_id = ? FOR UPDATE", [credentialId, vaultId]);
        if (!rows[0]) throw new HttpError(404, "NOT_FOUND", "Not found.");
        if (Number(rows[0].record_version) !== baseRecordVersion) throw new HttpError(409, "VERSION_CONFLICT", "This credential was changed by someone else.");
        const next = baseRecordVersion + 1;
        await connection.execute(
            `UPDATE vault_credentials SET record_version = ?, key_version = ?, encryption_version = ?, nonce = ?, ciphertext = ?, updated_by = ? WHERE id = ? AND vault_id = ?`,
            [next, input.keyVersion, input.encryptionVersion, nonce, ciphertext, userId, credentialId, vaultId]
        );
        await writeAudit(connection, { vaultId, actorId: userId, action: "credential.updated", resourceType: "credential", resourceId: credentialId, metadata: { recordVersion: next, keyVersion: input.keyVersion } });
    });
    return getCredential(pool, userId, vaultId, credentialId);
}

export async function deleteCredential(pool: Pool, userId: number, vaultId: string, credentialId: string, baseRecordVersion: number) {
    await withTransaction(pool, async (connection) => {
        const access = await authorize(connection, userId, vaultId, "credential:delete", { forUpdate: true });
        requireWritable(access);
        const [rows] = await connection.execute<RowDataPacket[]>("SELECT record_version FROM vault_credentials WHERE id = ? AND vault_id = ? FOR UPDATE", [credentialId, vaultId]);
        if (!rows[0]) throw new HttpError(404, "NOT_FOUND", "Not found.");
        if (Number(rows[0].record_version) !== baseRecordVersion) throw new HttpError(409, "VERSION_CONFLICT", "This credential was changed by someone else.");
        await connection.execute("DELETE FROM vault_credentials WHERE id = ? AND vault_id = ?", [credentialId, vaultId]);
        await writeAudit(connection, { vaultId, actorId: userId, action: "credential.deleted", resourceType: "credential", resourceId: credentialId });
    });
}

export type EnvelopeInput = { encapsulatedKey: string; wrappedKey: string; encryptionVersion: number };

/** The member's own envelope for the vault's current key version. */
export async function getMyEnvelope(pool: Pool, userId: number, vaultId: string) {
    const access = await authorize(pool, userId, vaultId, "vault:read");
    const [rows] = await pool.execute<RowDataPacket[]>(
        "SELECT * FROM vault_key_envelopes WHERE vault_id = ? AND user_id = ? AND key_version = ?",
        [vaultId, userId, access.keyVersion]
    );
    if (!rows[0]) throw new HttpError(404, "ENVELOPE_NOT_FOUND", "No key envelope exists for you in this vault.");
    const r = rows[0];
    return {
        vaultId,
        keyVersion: Number(r.key_version),
        senderUserId: Number(r.sender_user_id),
        senderKeyVersion: Number(r.sender_key_version),
        recipientKeyVersion: Number(r.recipient_key_version),
        encryptionVersion: Number(r.encryption_version),
        encapsulatedKey: toBase64(r.encapsulated_key),
        wrappedKey: toBase64(r.wrapped_key),
    };
}

/**
 * First envelope of a vault: the owner wraps the new DEK to themself (key_version 1) and the vault becomes `ready`.
 * Only allowed while the vault is `uninitialized`; later envelopes belong to the sharing flow (a later checkpoint).
 */
export async function initializeVaultCrypto(pool: Pool, userId: number, vaultId: string, input: EnvelopeInput) {
    if (input.encryptionVersion !== ENCRYPTION_VERSION) throw new HttpError(400, "UNSUPPORTED_VERSION", "Unsupported encryption version.");
    const encapsulatedKey = decodeBase64(input.encapsulatedKey, "encapsulatedKey", { exact: 65 }); // uncompressed P-256 point
    const wrappedKey = decodeBase64(input.wrappedKey, "wrappedKey", { exact: 48 }); // 32-byte DEK + 16-byte GCM tag
    await withTransaction(pool, async (connection) => {
        const access = await authorize(connection, userId, vaultId, "vault:rotate_key", { forUpdate: true });
        if (access.cryptoState !== "uninitialized" || access.keyVersion !== 1) throw new HttpError(409, "VAULT_ALREADY_READY", "This vault already has an encryption key.");
        const [keys] = await connection.execute<RowDataPacket[]>("SELECT key_version FROM user_crypto_keys WHERE user_id = ? AND status = 'active'", [userId]);
        if (!keys[0]) throw new HttpError(409, "KEYS_NOT_FOUND", "Create your account key record first.");
        const keyVersion = Number(keys[0].key_version);
        await connection.execute(
            `INSERT INTO vault_key_envelopes (vault_id, user_id, key_version, sender_user_id, sender_key_version, recipient_key_version, encryption_version, encapsulated_key, wrapped_key)
             VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`,
            [vaultId, userId, userId, keyVersion, keyVersion, input.encryptionVersion, encapsulatedKey, wrappedKey]
        );
        await connection.execute("UPDATE vault_spaces SET crypto_state = 'ready', row_version = row_version + 1 WHERE id = ?", [vaultId]);
        await writeAudit(connection, { vaultId, actorId: userId, action: "vault.crypto_initialized", resourceType: "vault", resourceId: vaultId, metadata: { keyVersion: 1 } });
    });
    return getMyEnvelope(pool, userId, vaultId);
}
