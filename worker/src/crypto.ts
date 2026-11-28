/**
 * Worker-side crypto helper: decrypts member Deriv tokens at rest
 * (AES-256-GCM, same envelope as api/_premium_handlers/_prem.js) using
 * node:crypto under the nodejs_compat flag.
 */
import crypto from 'node:crypto';

export const decryptToken = (encrypted: string, ivHex: string, tagHex: string, keyRaw: string): string => {
    let key: Buffer;
    if (keyRaw && /^[0-9a-f]{64}$/i.test(keyRaw)) key = Buffer.from(keyRaw, 'hex');
    else if (keyRaw) {
        const buf = Buffer.from(keyRaw, 'base64');
        key = buf.length === 32 ? buf : crypto.createHash('sha256').update(`premium:${keyRaw}`).digest();
    } else throw new Error('PREMIUM_ENCRYPTION_KEY not configured');
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]);
    return plain.toString('utf8');
};
