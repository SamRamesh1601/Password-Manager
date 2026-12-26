import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";

function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scryptCallback(password, salt, keylen, options, (error, derivedKey) => {
            if (error) reject(error);
            else resolve(derivedKey);
        });
    });
}

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/**
 * Hashes the client-derived auth key before it is stored. The browser already
 * stretches the master password with PBKDF2; scrypt adds a second, server-side
 * layer so a database leak does not expose usable login material.
 */
export async function hashAuthKey(authKey: string): Promise<string> {
    const salt = randomBytes(16);
    const derived = await scrypt(authKey, salt, SCRYPT_KEY_LENGTH, {
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
        maxmem: SCRYPT_MAXMEM,
    });
    return ["scrypt", SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString("base64"), derived.toString("base64")].join("$");
}

export async function verifyAuthKey(authKey: string, stored: string): Promise<boolean> {
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;

    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (![n, r, p].every(Number.isInteger) || n <= 0 || r <= 0 || p <= 0) return false;

    const salt = Buffer.from(parts[4], "base64");
    const expected = Buffer.from(parts[5], "base64");
    if (salt.length === 0 || expected.length === 0) return false;

    try {
        const derived = await scrypt(authKey, salt, expected.length, {
            N: n,
            r,
            p,
            maxmem: SCRYPT_MAXMEM,
        });
        return derived.length === expected.length && timingSafeEqual(derived, expected);
    } catch {
        return false;
    }
}

export function generateSessionToken(): string {
    return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}
