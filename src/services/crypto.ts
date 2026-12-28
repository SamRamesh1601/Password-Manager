import type { EncryptedVault, VaultData } from "../types";

const ITERATIONS = 600_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
    let binary = "";
    bytes.forEach((byte) => {
        binary += String.fromCharCode(byte);
    });
    return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
    if (!globalThis.crypto?.subtle) {
        throw new Error("Web Crypto API is unavailable in this browser.");
    }

    const material = await globalThis.crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
    ]);
}

export async function encryptVault(data: VaultData, password: string): Promise<EncryptedVault> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, ITERATIONS);
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(data)));
    return {
        format: "personal-password-manager",
        version: 1,
        kdf: "PBKDF2-SHA-256",
        iterations: ITERATIONS,
        salt: toBase64(salt),
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(ciphertext)),
    };
}

export async function decryptVault(envelope: EncryptedVault, password: string): Promise<VaultData> {
    if (
        envelope.format !== "personal-password-manager" ||
        envelope.version !== 1 ||
        envelope.kdf !== "PBKDF2-SHA-256" ||
        !Number.isInteger(envelope.iterations) ||
        envelope.iterations < 100_000 ||
        envelope.iterations > 2_000_000
    ) {
        throw new Error("This vault file format is not supported.");
    }
    const key = await deriveKey(password, fromBase64(envelope.salt), envelope.iterations);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(envelope.iv) }, key, fromBase64(envelope.ciphertext));
    const parsed = JSON.parse(decoder.decode(plaintext)) as VaultData;
    if (parsed.version !== 1 || !Array.isArray(parsed.credentials)) {
        throw new Error("The vault contents are invalid.");
    }
    return parsed;
}
