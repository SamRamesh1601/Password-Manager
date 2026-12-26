const AUTH_KDF_ITERATIONS = 600_000;
const encoder = new TextEncoder();

export const MASTER_PASSWORD_MIN_LENGTH = 12;

export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

/**
 * Derives the login verifier sent to the server from the master password.
 *
 * The master password itself never leaves the browser. The server only sees
 * this PBKDF2 output (which it hashes again with scrypt), while the vault is
 * encrypted with a separate key derived from the same password and the
 * envelope's random salt (see crypto.ts).
 */
export async function deriveAuthKey(password: string, email: string): Promise<string> {
    if (!globalThis.crypto?.subtle) {
        throw new Error("Web Crypto API is unavailable in this browser.");
    }

    const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    // The email is part of the salt so the same password yields a different
    // verifier for every account.
    const salt = encoder.encode(`personal-password-manager:auth:v1:${normalizeEmail(email)}`);
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations: AUTH_KDF_ITERATIONS, hash: "SHA-256" },
        material,
        256
    );

    return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
