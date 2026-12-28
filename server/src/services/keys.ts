import { createHash } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { HttpError } from "../authz/authorize.js";
import { withTransaction } from "../db/tx.js";
import { writeAudit } from "./audit.js";
import { decodeBase64, toBase64 } from "./binary.js";

export const ENCRYPTION_VERSION = 1;
export const KEY_ALGORITHM = "ECDH-P256";
export const KDF_NAME = "PBKDF2-SHA-256";
export const MIN_KDF_ITERATIONS = 600_000;
export const MAX_KDF_ITERATIONS = 2_000_000;

export type KeyRecordInput = {
    algorithm: string;
    publicKey: string;
    encryptedPrivateKey: string;
    privateKeyNonce: string;
    kdf: string;
    kdfIterations: number;
    kdfSalt: string;
    encryptionVersion: number;
};

function row(r: RowDataPacket) {
    return {
        keyVersion: Number(r.key_version),
        algorithm: String(r.algorithm),
        publicKey: toBase64(r.public_key),
        publicKeyFingerprint: String(r.public_key_fingerprint),
        encryptedPrivateKey: toBase64(r.encrypted_private_key),
        privateKeyNonce: toBase64(r.private_key_nonce),
        kdf: String(r.kdf),
        kdfIterations: Number(r.kdf_iterations),
        kdfSalt: toBase64(r.kdf_salt),
        encryptionVersion: Number(r.encryption_version),
    };
}

export async function getMyKeys(pool: Pool, userId: number) {
    const [rows] = await pool.execute<RowDataPacket[]>(
        "SELECT * FROM user_crypto_keys WHERE user_id = ? AND status = 'active' LIMIT 1",
        [userId]
    );
    if (!rows[0]) throw new HttpError(404, "KEYS_NOT_FOUND", "No key record exists for this account.");
    return row(rows[0]);
}

/**
 * Creates the first key record. The server stores opaque bytes: it checks shape and size only
 * (it cannot validate that the public key matches the encrypted private key).
 * Replacing an existing key record is deliberately not supported here (master-password change is a later checkpoint).
 */
export async function createMyKeys(pool: Pool, userId: number, input: KeyRecordInput) {
    if (input.algorithm !== KEY_ALGORITHM) throw new HttpError(400, "UNSUPPORTED_ALGORITHM", "Unsupported key algorithm.");
    if (input.kdf !== KDF_NAME) throw new HttpError(400, "UNSUPPORTED_KDF", "Unsupported KDF.");
    if (input.encryptionVersion !== ENCRYPTION_VERSION) throw new HttpError(400, "UNSUPPORTED_VERSION", "Unsupported encryption version.");
    if (input.kdfIterations < MIN_KDF_ITERATIONS || input.kdfIterations > MAX_KDF_ITERATIONS) {
        throw new HttpError(400, "INVALID_KDF_PARAMS", "KDF iteration count is out of range.");
    }
    const publicKey = decodeBase64(input.publicKey, "publicKey", { exact: 91 }); // SPKI for P-256
    const encryptedPrivateKey = decodeBase64(input.encryptedPrivateKey, "encryptedPrivateKey", { min: 32, max: 512 });
    const nonce = decodeBase64(input.privateKeyNonce, "privateKeyNonce", { exact: 12 });
    const salt = decodeBase64(input.kdfSalt, "kdfSalt", { exact: 16 });
    const fingerprint = createHash("sha256").update(publicKey).digest("hex");

    await withTransaction(pool, async (connection) => {
        const [existing] = await connection.execute<RowDataPacket[]>(
            "SELECT id FROM user_crypto_keys WHERE user_id = ? AND status = 'active' FOR UPDATE",
            [userId]
        );
        if (existing.length > 0) throw new HttpError(409, "KEYS_EXIST", "A key record already exists for this account.");
        await connection.execute(
            `INSERT INTO user_crypto_keys
               (user_id, key_version, status, algorithm, public_key, public_key_fingerprint, encrypted_private_key, private_key_nonce,
                kdf, kdf_iterations, kdf_salt, encryption_version, active_flag)
             VALUES (?, 1, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [userId, input.algorithm, publicKey, fingerprint, encryptedPrivateKey, nonce, input.kdf, input.kdfIterations, salt, input.encryptionVersion]
        );
        await writeAudit(connection, { vaultId: null, actorId: userId, action: "keys.created", resourceType: "user", resourceId: String(userId), metadata: { keyVersion: 1 } });
    });
    return getMyKeys(pool, userId);
}
