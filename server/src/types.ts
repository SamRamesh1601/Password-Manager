/**
 * Encrypted vault envelope produced by the browser (src/services/crypto.ts).
 * The server stores and returns it as-is; it never receives the master
 * password or plaintext credentials.
 */
export type EncryptedVaultEnvelope = {
    format: "personal-password-manager";
    version: 1;
    kdf: "PBKDF2-SHA-256";
    iterations: number;
    salt: string;
    iv: string;
    ciphertext: string;
};

export type AuthUser = {
    id: number;
    email: string;
};
