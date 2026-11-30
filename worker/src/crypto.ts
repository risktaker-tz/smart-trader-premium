import crypto from 'node:crypto';

// Premium stores ciphertext, IV and authentication tag as Base64.
export const decryptToken = (
    encrypted: string,
    ivBase64: string,
    tagBase64: string,
    encryptionKey: string | undefined,
    serviceRoleKey: string | undefined
): string => {
    const explicitKey = encryptionKey
        ? Buffer.from(encryptionKey, /^[0-9a-f]{64}$/i.test(encryptionKey) ? 'hex' : 'base64')
        : undefined;
    const key = explicitKey?.length === 32
        ? explicitKey
        : serviceRoleKey
          ? crypto.createHash('sha256').update(`premium:${serviceRoleKey}`).digest()
          : undefined;
    if (!key) throw new Error('Premium encryption key not configured');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivBase64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagBase64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8');
};
