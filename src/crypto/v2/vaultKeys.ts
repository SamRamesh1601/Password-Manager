import { CipherSuite, DhkemP256HkdfSha256, HkdfSha256, Aes256Gcm } from "@hpke/core";
import { fromBase64, toBase64, utf8, wipe } from "./encoding";
import { ENCRYPTION_VERSION, vaultKeyInfo } from "./format";
import type { UnlockedUserKeys } from "./userKeys";

const suite = new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });

const importSpki = (spki: Uint8Array<ArrayBuffer>): Promise<CryptoKey> => crypto.subtle.importKey("spki", spki, { name: "ECDH", namedCurve: "P-256" }, true, []);

export type KeyEnvelope = { encapsulatedKey: string; wrappedKey: string; encryptionVersion: number };

/** A fresh random 256-bit vault key (DEK). Raw bytes are needed transiently for HPKE; wipe them after use. */
export const generateVaultKeyBytes = (): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(32));

export const importVaultKey = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
    crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

/**
 * HPKE Auth mode (RFC 9180): the recipient can verify that the envelope was made by the holder of the sender's private key.
 * In this checkpoint sender == recipient (the vault owner wraps to themself).
 */
export async function wrapVaultKey(
    dekBytes: Uint8Array<ArrayBuffer>,
    vaultId: string,
    keyVersion: number,
    sender: UnlockedUserKeys,
    recipient: { userId: number; publicKeySpki: Uint8Array<ArrayBuffer> }
): Promise<KeyEnvelope> {
    const recipientPublicKey = await importSpki(recipient.publicKeySpki);
    const ctx = await suite.createSenderContext({
        recipientPublicKey,
        senderKey: { privateKey: sender.privateKey, publicKey: sender.publicKey },
        info: utf8.encode(vaultKeyInfo(vaultId, recipient.userId, keyVersion)),
    });
    const wrapped = await ctx.seal(dekBytes);
    return { encapsulatedKey: toBase64(ctx.enc), wrappedKey: toBase64(wrapped), encryptionVersion: ENCRYPTION_VERSION };
}

export async function unwrapVaultKey(
    envelope: KeyEnvelope,
    vaultId: string,
    keyVersion: number,
    recipient: UnlockedUserKeys,
    senderPublicKeySpki: Uint8Array<ArrayBuffer>
): Promise<CryptoKey> {
    if (envelope.encryptionVersion !== ENCRYPTION_VERSION) throw new Error("Unsupported format.");
    let raw: Uint8Array<ArrayBuffer> | null = null;
    try {
        const senderPublicKey = await importSpki(senderPublicKeySpki);
        const ctx = await suite.createRecipientContext({
            recipientKey: { privateKey: recipient.privateKey, publicKey: recipient.publicKey },
            enc: fromBase64(envelope.encapsulatedKey),
            senderPublicKey,
            info: utf8.encode(vaultKeyInfo(vaultId, recipient.userId, keyVersion)),
        });
        raw = new Uint8Array(await ctx.open(fromBase64(envelope.wrappedKey)));
        if (raw.length !== 32) throw new Error("bad key");
        return await importVaultKey(raw);
    } catch {
        throw new Error("Could not open the vault key.");
    } finally {
        if (raw) wipe(raw);
    }
}
