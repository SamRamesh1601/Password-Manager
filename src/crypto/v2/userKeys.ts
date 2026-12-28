import { fromBase64, fromUtf8, randomBytes, toBase64, toHex, utf8, wipe } from "./encoding";
import { ENCRYPTION_VERSION, KDF_ITERATIONS, KDF_NAME, KEY_ALGORITHM, MAX_KDF_ITERATIONS, MIN_KDF_ITERATIONS, userKeyAad } from "./format";

/** Shape returned by / sent to `/api/keys/me`. */
export type UserKeyRecord = {
    algorithm: string;
    publicKey: string; // base64 SPKI
    encryptedPrivateKey: string; // base64 AES-GCM(PKCS#8)
    privateKeyNonce: string;
    kdf: string;
    kdfIterations: number;
    kdfSalt: string;
    encryptionVersion: number;
    keyVersion?: number;
    publicKeyFingerprint?: string;
};

/** Unlocked key pair, held in tab memory only. Both keys are non-extractable CryptoKeys. */
export type UnlockedUserKeys = {
    userId: number;
    keyVersion: number;
    privateKey: CryptoKey;
    publicKey: CryptoKey;
    publicKeySpki: Uint8Array<ArrayBuffer>;
};

const EC = { name: "ECDH", namedCurve: "P-256" } as const;

async function deriveKek(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
    const material = await crypto.subtle.importKey("raw", utf8.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function importPair(pkcs8: Uint8Array<ArrayBuffer>, spki: Uint8Array<ArrayBuffer>) {
    const privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, EC, false, ["deriveBits"]);
    const publicKey = await crypto.subtle.importKey("spki", spki, EC, true, []);
    return { privateKey, publicKey };
}

export async function publicKeyFingerprint(spki: Uint8Array<ArrayBuffer>): Promise<string> {
    return toHex(await crypto.subtle.digest("SHA-256", spki));
}

/** First-time setup: new key pair, private key wrapped under a KEK derived from the master password with a fresh random salt. */
export async function createUserKeys(password: string, userId: number, keyVersion = 1): Promise<{ record: UserKeyRecord; keys: UnlockedUserKeys }> {
    const pair = await crypto.subtle.generateKey(EC, true, ["deriveBits"]);
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const salt = randomBytes(16);
    const nonce = randomBytes(12);
    try {
        const kek = await deriveKek(password, salt, KDF_ITERATIONS);
        const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: utf8.encode(userKeyAad(userId, keyVersion)) }, kek, pkcs8);
        const { privateKey, publicKey } = await importPair(pkcs8, spki);
        return {
            record: {
                algorithm: KEY_ALGORITHM,
                publicKey: toBase64(spki),
                encryptedPrivateKey: toBase64(encrypted),
                privateKeyNonce: toBase64(nonce),
                kdf: KDF_NAME,
                kdfIterations: KDF_ITERATIONS,
                kdfSalt: toBase64(salt),
                encryptionVersion: ENCRYPTION_VERSION,
            },
            keys: { userId, keyVersion, privateKey, publicKey, publicKeySpki: spki },
        };
    } finally {
        wipe(pkcs8);
    }
}

/** Unlock with the master password. A wrong password or any tampered field fails the same way (GCM tag check). */
export async function unlockUserKeys(password: string, userId: number, record: UserKeyRecord): Promise<UnlockedUserKeys> {
    const keyVersion = record.keyVersion ?? 1;
    if (record.algorithm !== KEY_ALGORITHM || record.kdf !== KDF_NAME || record.encryptionVersion !== ENCRYPTION_VERSION) throw new Error("Unsupported key format.");
    if (!Number.isInteger(record.kdfIterations) || record.kdfIterations < MIN_KDF_ITERATIONS || record.kdfIterations > MAX_KDF_ITERATIONS) throw new Error("Unsupported key format.");
    const spki = fromBase64(record.publicKey);
    let pkcs8: Uint8Array<ArrayBuffer> | null = null;
    try {
        const kek = await deriveKek(password, fromBase64(record.kdfSalt), record.kdfIterations);
        pkcs8 = new Uint8Array(
            await crypto.subtle.decrypt(
                { name: "AES-GCM", iv: fromBase64(record.privateKeyNonce), additionalData: utf8.encode(userKeyAad(userId, keyVersion, record.encryptionVersion)) },
                kek,
                fromBase64(record.encryptedPrivateKey)
            )
        );
        const { privateKey, publicKey } = await importPair(pkcs8, spki);
        // Guard against a server swapping the public key: it must be the public half of the private key we just decrypted.
        const priv = await crypto.subtle.importKey("pkcs8", pkcs8, EC, true, ["deriveBits"]);
        const privJwk = await crypto.subtle.exportKey("jwk", priv);
        const pubJwk = await crypto.subtle.exportKey("jwk", publicKey);
        if (privJwk.x !== pubJwk.x || privJwk.y !== pubJwk.y) throw new Error("bad key");
        return { userId, keyVersion, privateKey, publicKey, publicKeySpki: spki };
    } catch {
        throw new Error("Could not unlock your keys. Check your master password.");
    } finally {
        if (pkcs8) wipe(pkcs8);
    }
}

export { fromUtf8 };
