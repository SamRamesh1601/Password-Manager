/** Format identifiers and AAD / HPKE-info builders. Every value that binds a ciphertext to its context is defined here. */
export const ENCRYPTION_VERSION = 1;
export const KEY_ALGORITHM = "ECDH-P256";
export const KDF_NAME = "PBKDF2-SHA-256";
export const KDF_ITERATIONS = 600_000;
export const MIN_KDF_ITERATIONS = 600_000;
export const MAX_KDF_ITERATIONS = 2_000_000;

export const userKeyAad = (userId: number, keyVersion: number, encVersion = ENCRYPTION_VERSION) => `pm:v2:userkey|${userId}|${keyVersion}|${encVersion}`;
export const vaultKeyInfo = (vaultId: string, recipientId: number, keyVersion: number) => `pm:v2:vek|${vaultId}|${recipientId}|${keyVersion}`;
export const credentialAad = (vaultId: string, credentialId: string, keyVersion: number, recordVersion: number, encVersion = ENCRYPTION_VERSION) =>
    `pm:v2:cred|${vaultId}|${credentialId}|${keyVersion}|${recordVersion}|${encVersion}`;
