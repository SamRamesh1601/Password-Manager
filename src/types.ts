export type AuthUser = {
    id: number;
    email: string;
};

export type Credential = {
    id: string;
    title: string;
    username: string;
    password: string;
    ipAddress: string;
    notes: string;
    createdAt: string;
    updatedAt: string;
};

export type VaultData = {
    version: 1;
    credentials: Credential[];
};

export type EncryptedVault = {
    format: "personal-password-manager";
    version: 1;
    kdf: "PBKDF2-SHA-256";
    iterations: number;
    salt: string;
    iv: string;
    ciphertext: string;
};
