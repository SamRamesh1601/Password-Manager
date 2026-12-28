import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decryptCredential, encryptCredential, parsePayload, type CredentialPayload } from "./credentials";
import { fromBase64, toBase64 } from "./encoding";
import { createUserKeys, publicKeyFingerprint, unlockUserKeys } from "./userKeys";
import { generateVaultKeyBytes, importVaultKey, unwrapVaultKey, wrapVaultKey } from "./vaultKeys";

const PASSWORD = "correct horse battery staple 42";
const VAULT = "11111111-1111-4111-8111-111111111111";
const CRED = "22222222-2222-4222-8222-222222222222";
const payload: CredentialPayload = { v: 1, type: "login", title: "Router", username: "admin", password: "s3cret!", host: "192.168.1.1", notes: "", fields: [{ label: "PIN", value: "1234", secret: true }] };

const flip = (b64: string, index = 0): string => {
    const bytes = fromBase64(b64);
    bytes[index] ^= 1;
    return toBase64(bytes);
};
const rejects = (fn: () => Promise<unknown>) => assert.rejects(fn);

async function vaultSetup() {
    const { record, keys } = await createUserKeys(PASSWORD, 7);
    const dek = generateVaultKeyBytes();
    const envelope = await wrapVaultKey(dek, VAULT, 1, keys, { userId: 7, publicKeySpki: keys.publicKeySpki });
    const key = await unwrapVaultKey(envelope, VAULT, 1, keys, keys.publicKeySpki);
    return { record, keys, envelope, key, dek };
}

describe("user key record", () => {
    it("round-trips and matches the sizes the server enforces", async () => {
        const { record, keys } = await createUserKeys(PASSWORD, 7);
        assert.equal(fromBase64(record.publicKey).length, 91);
        assert.equal(fromBase64(record.kdfSalt).length, 16);
        assert.equal(fromBase64(record.privateKeyNonce).length, 12);
        assert.equal(record.kdfIterations, 600_000);
        const unlocked = await unlockUserKeys(PASSWORD, 7, record);
        assert.deepEqual(unlocked.publicKeySpki, keys.publicKeySpki);
        assert.equal((await publicKeyFingerprint(keys.publicKeySpki)).length, 64);
    });
    it("rejects a wrong password, a different user id, a different key version and any flipped field", async () => {
        const { record } = await createUserKeys(PASSWORD, 7);
        await rejects(() => unlockUserKeys("wrong password", 7, record));
        await rejects(() => unlockUserKeys(PASSWORD, 8, record));
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...record, keyVersion: 2 }));
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...record, encryptedPrivateKey: flip(record.encryptedPrivateKey, 5) }));
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...record, privateKeyNonce: flip(record.privateKeyNonce) }));
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...record, kdfSalt: flip(record.kdfSalt) }));
    });
    it("rejects a swapped public key and unsupported parameters", async () => {
        const a = await createUserKeys(PASSWORD, 7);
        const b = await createUserKeys(PASSWORD, 7);
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...a.record, publicKey: b.record.publicKey }));
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...a.record, kdfIterations: 1000 }));
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...a.record, encryptionVersion: 2 }));
        await rejects(() => unlockUserKeys(PASSWORD, 7, { ...a.record, algorithm: "RSA" }));
    });
    it("uses a fresh salt and key pair per user", async () => {
        const a = await createUserKeys(PASSWORD, 1);
        const b = await createUserKeys(PASSWORD, 1);
        assert.notEqual(a.record.kdfSalt, b.record.kdfSalt);
        assert.notEqual(a.record.publicKey, b.record.publicKey);
    });
});

describe("vault key envelope (HPKE Auth mode)", () => {
    it("round-trips and matches the sizes the server enforces", async () => {
        const { envelope, key, dek } = await vaultSetup();
        assert.equal(fromBase64(envelope.encapsulatedKey).length, 65);
        assert.equal(fromBase64(envelope.wrappedKey).length, 48);
        // The unwrapped key equals the original DEK: it decrypts what the original encrypts.
        const original = await importVaultKey(dek);
        const enc = await encryptCredential(original, { vaultId: VAULT, credentialId: CRED, keyVersion: 1, recordVersion: 1 }, payload);
        assert.deepEqual(await decryptCredential(key, { ...enc, id: CRED, vaultId: VAULT, recordVersion: 1 }), payload);
    });
    it("is bound to vault id, recipient id and key version", async () => {
        const { envelope, keys } = await vaultSetup();
        await rejects(() => unwrapVaultKey(envelope, "33333333-3333-4333-8333-333333333333", 1, keys, keys.publicKeySpki));
        await rejects(() => unwrapVaultKey(envelope, VAULT, 2, keys, keys.publicKeySpki));
        await rejects(() => unwrapVaultKey(envelope, VAULT, 1, { ...keys, userId: 8 }, keys.publicKeySpki));
    });
    it("rejects an envelope forged by someone other than the expected sender (e.g. the server)", async () => {
        const owner = await createUserKeys(PASSWORD, 7);
        const attacker = await createUserKeys("attacker password", 99);
        const forged = await wrapVaultKey(generateVaultKeyBytes(), VAULT, 1, attacker.keys, { userId: 7, publicKeySpki: owner.keys.publicKeySpki });
        await rejects(() => unwrapVaultKey(forged, VAULT, 1, owner.keys, owner.keys.publicKeySpki));
    });
    it("rejects tampered or foreign envelopes", async () => {
        const { envelope, keys } = await vaultSetup();
        await rejects(() => unwrapVaultKey({ ...envelope, wrappedKey: flip(envelope.wrappedKey, 3) }, VAULT, 1, keys, keys.publicKeySpki));
        await rejects(() => unwrapVaultKey({ ...envelope, encapsulatedKey: flip(envelope.encapsulatedKey, 10) }, VAULT, 1, keys, keys.publicKeySpki));
        await rejects(() => unwrapVaultKey({ ...envelope, encryptionVersion: 2 }, VAULT, 1, keys, keys.publicKeySpki));
        const other = await createUserKeys(PASSWORD, 7);
        await rejects(() => unwrapVaultKey(envelope, VAULT, 1, other.keys, keys.publicKeySpki));
    });
});

describe("credential records", () => {
    it("rejects any change to vault, credential id, key version or record version (AAD binding)", async () => {
        const { key } = await vaultSetup();
        const enc = await encryptCredential(key, { vaultId: VAULT, credentialId: CRED, keyVersion: 1, recordVersion: 3 }, payload);
        const base = { ...enc, id: CRED, vaultId: VAULT, recordVersion: 3 };
        assert.deepEqual(await decryptCredential(key, base), payload);
        await rejects(() => decryptCredential(key, { ...base, vaultId: "33333333-3333-4333-8333-333333333333" }));
        await rejects(() => decryptCredential(key, { ...base, id: "33333333-3333-4333-8333-333333333333" }));
        await rejects(() => decryptCredential(key, { ...base, keyVersion: 2 }));
        await rejects(() => decryptCredential(key, { ...base, recordVersion: 2 }));
        await rejects(() => decryptCredential(key, { ...base, encryptionVersion: 2 }));
    });
    it("rejects flipped ciphertext, tag and nonce", async () => {
        const { key } = await vaultSetup();
        const enc = await encryptCredential(key, { vaultId: VAULT, credentialId: CRED, keyVersion: 1, recordVersion: 1 }, payload);
        const base = { ...enc, id: CRED, vaultId: VAULT, recordVersion: 1 };
        const len = fromBase64(enc.ciphertext).length;
        await rejects(() => decryptCredential(key, { ...base, ciphertext: flip(enc.ciphertext, 0) }));
        await rejects(() => decryptCredential(key, { ...base, ciphertext: flip(enc.ciphertext, len - 1) }));
        await rejects(() => decryptCredential(key, { ...base, nonce: flip(enc.nonce) }));
    });
    it("cannot be decrypted with a different vault key", async () => {
        const a = await vaultSetup();
        const b = await vaultSetup();
        const enc = await encryptCredential(a.key, { vaultId: VAULT, credentialId: CRED, keyVersion: 1, recordVersion: 1 }, payload);
        await rejects(() => decryptCredential(b.key, { ...enc, id: CRED, vaultId: VAULT, recordVersion: 1 }));
    });
    it("validates payloads (unknown keys, wrong types, limits, bad enum)", () => {
        assert.deepEqual(parsePayload(payload), payload);
        for (const bad of [null, [], "x", { ...payload, extra: 1 }, { ...payload, v: 2 }, { ...payload, type: "weird" }, { ...payload, title: 5 }, { ...payload, notes: "x".repeat(20_001) }, { ...payload, fields: [{ label: "a", value: "b" }] }, { ...payload, fields: Array(51).fill({ label: "a", value: "b", secret: false }) }]) {
            assert.throws(() => parsePayload(bad));
        }
    });
    it("refuses to encrypt an invalid payload", async () => {
        const { key } = await vaultSetup();
        await rejects(() => encryptCredential(key, { vaultId: VAULT, credentialId: CRED, keyVersion: 1, recordVersion: 1 }, { ...payload, type: "nope" } as never));
    });
    it("produces a unique nonce for every encryption (20,000 samples)", async () => {
        const { key } = await vaultSetup();
        const seen = new Set<string>();
        for (let i = 0; i < 20_000; i++) {
            const { nonce } = await encryptCredential(key, { vaultId: VAULT, credentialId: CRED, keyVersion: 1, recordVersion: i + 1 }, payload);
            seen.add(nonce);
        }
        assert.equal(seen.size, 20_000);
    });
});
