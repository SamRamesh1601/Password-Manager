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

export type VaultRelation = "personal" | "owned" | "shared";

export type VaultSummary = {
    id: string;
    type: "personal" | "project";
    name: string;
    description: string | null;
    role: string;
    relation: VaultRelation;
    cryptoState: "uninitialized" | "ready";
    keyVersion: number;
    rotationRequired: boolean;
    rowVersion: number;
    memberCount: number;
    credentialCount: number;
    createdAt: string;
    updatedAt: string;
};
