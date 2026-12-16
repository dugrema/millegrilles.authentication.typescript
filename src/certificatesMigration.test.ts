// @vitest-environment node
// Runs under Node on purpose: the SubtleCrypto + asn1js calls hit a jsdom cross-realm
// `instanceof Uint8Array` mismatch that does not exist in a browser, and the crypto
// library itself is tested the same way.
import { describe, expect, it } from 'vitest';
import { certificates, multiencoding } from 'millegrilles.cryptography';

/**
 * Regression tests for the removal of the private `@dugrema/node-forge` fork
 * (see docs/migration-notes.md). They cover the two migrated call sites:
 *   - `AuthenticationConnectionWorker.createCertificateRequest` (src/workers/connection.worker.ts)
 *   - `ActivateCode`'s CSR check and system keyfile unlocking (src/ActivateCode.tsx)
 */

/** Same mapping as `AuthenticationConnectionWorker.createCertificateRequest`. */
async function createCertificateRequest(username: string, userId?: string) {
    const result = await certificates.generateCsr(username, userId);
    return {
        pem: result.csr,
        privateKeyPem: result.privateKeyPem,
        privateKey: result.privateKey,
        publicKey: result.publicKey,
        cleChiffrement: result.cleChiffrement,
    };
}

// Written by the old `@dugrema/node-forge` fork: a PKCS#8 whose privateKey holds the
// RFC 8410 OCTET STRING plus the public key appended to it. Existing keyfiles look like this.
const LEGACY_PRIVATE_PEM = `-----BEGIN PRIVATE KEY-----
ME4CAQAwBQYDK2VwBEIEILq9hBT8x+j38MQdFjx5EZUO+15+OWFfWsEVdbULOMiJ
OT/3sG07S6nyHpQD71VdQAM17uBzhQ+OMoAKWRjIP+U=
-----END PRIVATE KEY-----`;
const LEGACY_PRIVATE_HEX = 'babd8414fcc7e8f7f0c41d163c7911950efb5e7e39615f5ac11575b50b38c889';

// Same key, written by the fork as PBES2 / PBKDF2-HMAC-SHA512 / AES-256-CBC.
const LEGACY_ENCRYPTED_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIGtMEkGCSqGSIb3DQEFDTA8MBsGCSqGSIb3DQEFDDAOBAj52joL+fVm5gICCAAw
HQYJYIZIAWUDBAEqBBBdAUqIYES+PCXKj7VkyNd/BGBvmIssujxII+fPu1f40iLl
B1rEjTsUI34K+u5xD32ne6Eweb5BPZNS479Y1optjYXTe4pmrbIvvVWw8oYkCg1C
jKvpFJjoRMzLA3jzzWW1z8rANlqqXlTDUaK1LIBGVG8=
-----END ENCRYPTED PRIVATE KEY-----`;
const LEGACY_ENCRYPTED_PASSWORD = 'HTGUELI3x7TevB12aQIyit/4eckiRm2kuFx/5xvpW30';
const LEGACY_ENCRYPTED_HEX = 'f5fe1a63a7abec682c3534a812e847e51e40da66c545c26e908227367936eea8';

// `openssl genpkey -algorithm ED25519 -aes-256-cbc`: PBES2 / PBKDF2-HMAC-SHA256 /
// AES-256-CBC. The seed is the one openssl reports for the same file.
const OPENSSL_ENCRYPTED_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIGjMF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBDlO9LSJkRnJbhJBN3t
vZlsAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBKgQQcOTRI4CzpOXehYvj
flKXewRAI4sneFH9XBqaoMBWcI0wLjQi+EgrWN/5ckabzn7m+o+O09sxFUt6Bal4
5Hs4Q6VPtYX9GGPnqS36xj34YKtjHw==
-----END ENCRYPTED PRIVATE KEY-----`;
const OPENSSL_ENCRYPTED_PASSWORD = 'mot-de-passe-2026';
const OPENSSL_ENCRYPTED_HEX = '9d5db03454e2518ed1f98584710f1da98cb8b92e48752789c8054fc89f1ae19c';

describe('CSR generation (connection.worker.createCertificateRequest)', () => {

    it('keeps the shape that Login.tsx and the IDB entries expect (`pem`, not `csr`)', async () => {
        const entry = await createCertificateRequest('alice@exemple.org');

        expect(entry.pem).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----/);
        expect(entry.privateKeyPem).toMatch(/^-----BEGIN PRIVATE KEY-----/);
        expect(entry.privateKey).toHaveLength(32);     // ed25519 seed
        expect(entry.publicKey).toHaveLength(32);
        // Clé de chiffrement V2 indépendante (extension X-Key) — politique par
        // défaut P-384 > X448 > X25519 (clean break D-Q2/Q7: plus de x25519*).
        expect(entry.cleChiffrement).toBeDefined();
        expect(['secp384r1', 'x448', 'x25519']).toContain(entry.cleChiffrement.algo);
        expect(entry.cleChiffrement.publicKey.length).toBeGreaterThan(0);
    });

    it('writes standard RFC 8410 keys, unlike the old fork', async () => {
        const entry = await createCertificateRequest('alice@exemple.org');
        // No public key appended to the seed: `openssl pkey` reads what we now write.
        expect(multiencoding.encodeHex(await certificates.loadPrivateKeyEd25519(entry.privateKeyPem)))
            .toBe(multiencoding.encodeHex(entry.privateKey));
    });

    it('reads the username back the way ActivateCode does', async () => {
        const entry = await createCertificateRequest('alice@exemple.org');
        const csr = entry.pem;  // This is what `verifyRecoveryCode` returns from the server.

        expect((await certificates.verifyCsr(csr)).commonName).toBe('alice@exemple.org');
    });

    it('returns the userId extension so the recovery flow can double-check the account', async () => {
        const entry = await createCertificateRequest('alice@exemple.org', '0123456789abcdef');
        const verified = await certificates.verifyCsr(entry.pem);

        expect(verified.commonName).toBe('alice@exemple.org');
        expect(verified.userId).toBe('0123456789abcdef');
        expect(verified.publicKeyHex).toBe(multiencoding.encodeHex(entry.publicKey));
    });

    it('rejects a tampered request instead of trusting the common name', async () => {
        const entry = await createCertificateRequest('alice@exemple.org');
        const body = entry.pem.split('\n').filter(line => line && !line.startsWith('-----'));
        // Flip one character of the base64 body: the self-signature no longer matches.
        const corrupted = '-----BEGIN CERTIFICATE REQUEST-----\n'
            + body[0].slice(0, -1) + 'A\n'
            + body.slice(1).join('\n')
            + '-----END CERTIFICATE REQUEST-----';

        await expect(certificates.verifyCsr(corrupted)).rejects.toThrow();
    });
});

describe('system keyfile unlocking (ActivateCode.activateDelegation)', () => {

    it('loads a legacy (node-forge written) unencrypted keyfile', async () => {
        expect(certificates.isEncryptedPrivateKeyPem(LEGACY_PRIVATE_PEM)).toBe(false);
        expect(multiencoding.encodeHex(await certificates.loadPrivateKeyEd25519(LEGACY_PRIVATE_PEM)))
            .toBe(LEGACY_PRIVATE_HEX);
    });

    it('loads a legacy password-protected keyfile without re-keying', async () => {
        expect(certificates.isEncryptedPrivateKeyPem(LEGACY_ENCRYPTED_PEM)).toBe(true);
        expect(multiencoding.encodeHex(
            await certificates.loadPrivateKeyEd25519(LEGACY_ENCRYPTED_PEM, LEGACY_ENCRYPTED_PASSWORD)))
            .toBe(LEGACY_ENCRYPTED_HEX);
    });

    it('loads a keyfile encrypted by openssl today', async () => {
        expect(certificates.isEncryptedPrivateKeyPem(OPENSSL_ENCRYPTED_PEM)).toBe(true);
        expect(multiencoding.encodeHex(
            await certificates.loadPrivateKeyEd25519(OPENSSL_ENCRYPTED_PEM, OPENSSL_ENCRYPTED_PASSWORD)))
            .toBe(OPENSSL_ENCRYPTED_HEX);
    });

    it('fails with a clear error on a wrong or missing password', async () => {
        await expect(certificates.loadPrivateKeyEd25519(LEGACY_ENCRYPTED_PEM, 'mauvais-mot-de-passe'))
            .rejects.toThrow('Unable to decrypt the private key (wrong password?)');
        await expect(certificates.loadPrivateKeyEd25519(LEGACY_ENCRYPTED_PEM))
            .rejects.toThrow('The private key is encrypted, a password is required');
    });

    it('ignores a password given for an unencrypted key', async () => {
        expect(multiencoding.encodeHex(await certificates.loadPrivateKeyEd25519(LEGACY_PRIVATE_PEM, 'unused')))
            .toBe(LEGACY_PRIVATE_HEX);
    });
});
