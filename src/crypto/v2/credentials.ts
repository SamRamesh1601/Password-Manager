import { fromBase64, fromUtf8, randomBytes, toBase64, utf8 } from "./encoding";
import { credentialAad, ENCRYPTION_VERSION } from "./format";

export const CREDENTIAL_TYPES = ["login", "api_key", "database", "server", "note", "other"] as const;
export type CredentialType = (typeof CREDENTIAL_TYPES)[number];

export type CredentialPayload = {
    v: 1;
    type: CredentialType;
    title: string;
    username: string;
    password: string;
    host: string;
    notes: string;
    fields: { label: string; value: string; secret: boolean }[];
};

export type EncryptedCredential = { nonce: string; ciphertext: string; keyVersion: number; encryptionVersion: number };

const LIMITS = { title: 200, short: 500, password: 2000, notes: 20_000, fields: 50, fieldLabel: 100, fieldValue: 5000 };

const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Validates decrypted JSON (V1 trusted decrypted data blindly). Throws on anything unexpected; unknown keys are rejected. */
export function parsePayload(value: unknown): CredentialPayload {
    const o = value as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("Invalid credential data.");
    const allowed = new Set(["v", "type", "title", "username", "password", "host", "notes", "fields"]);
    if (Object.keys(o).some((k) => !allowed.has(k))) throw new Error("Invalid credential data.");
    if (o.v !== 1 || !CREDENTIAL_TYPES.includes(o.type as CredentialType)) throw new Error("Invalid credential data.");
    if (!isStr(o.title, LIMITS.title) || !isStr(o.username, LIMITS.short) || !isStr(o.password, LIMITS.password) || !isStr(o.host, LIMITS.short) || !isStr(o.notes, LIMITS.notes)) {
        throw new Error("Invalid credential data.");
    }
    if (!Array.isArray(o.fields) || o.fields.length > LIMITS.fields) throw new Error("Invalid credential data.");
    const fields = o.fields.map((f) => {
        const r = f as Record<string, unknown>;
        if (!r || !isStr(r.label, LIMITS.fieldLabel) || !isStr(r.value, LIMITS.fieldValue) || typeof r.secret !== "boolean" || Object.keys(r).length !== 3) throw new Error("Invalid credential data.");
        return { label: r.label, value: r.value, secret: r.secret };
    });
    return { v: 1, type: o.type as CredentialType, title: o.title, username: o.username, password: o.password, host: o.host, notes: o.notes, fields };
}

/** Encrypts one record. `recordVersion` is the version this ciphertext will have on the server (create = 1, update = base + 1). */
export async function encryptCredential(
    dek: CryptoKey,
    ctx: { vaultId: string; credentialId: string; keyVersion: number; recordVersion: number },
    payload: CredentialPayload
): Promise<EncryptedCredential> {
    const checked = parsePayload(payload);
    const nonce = randomBytes(12);
    const aad = utf8.encode(credentialAad(ctx.vaultId, ctx.credentialId, ctx.keyVersion, ctx.recordVersion));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad }, dek, utf8.encode(JSON.stringify(checked)));
    return { nonce: toBase64(nonce), ciphertext: toBase64(ciphertext), keyVersion: ctx.keyVersion, encryptionVersion: ENCRYPTION_VERSION };
}

export async function decryptCredential(
    dek: CryptoKey,
    record: EncryptedCredential & { id: string; vaultId: string; recordVersion: number }
): Promise<CredentialPayload> {
    if (record.encryptionVersion !== ENCRYPTION_VERSION) throw new Error("Unsupported credential format.");
    try {
        const aad = utf8.encode(credentialAad(record.vaultId, record.id, record.keyVersion, record.recordVersion, record.encryptionVersion));
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(record.nonce), additionalData: aad }, dek, fromBase64(record.ciphertext));
        return parsePayload(JSON.parse(fromUtf8(plain)));
    } catch {
        throw new Error("This credential could not be decrypted or has been tampered with.");
    }
}
