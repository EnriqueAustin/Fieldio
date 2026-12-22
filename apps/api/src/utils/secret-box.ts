import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { config } from '../config/env';
import { logger } from './logger';

const PREFIX = 'enc:v1:';

const key = () => (config.DATA_ENCRYPTION_KEY ? createHash('sha256').update(config.DATA_ENCRYPTION_KEY).digest() : null);

export const isEncryptionConfigured = () => Boolean(config.DATA_ENCRYPTION_KEY);

/** Encrypts a secret for storage. Without DATA_ENCRYPTION_KEY it is stored as it is. */
export function sealSecret(plain: string): string {
    const k = key();
    if (!k || plain.startsWith(PREFIX)) return plain;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', k, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** Reads a stored secret, including one saved before encryption was on. Null when it can't be decrypted. */
export function openSecret(stored: string | null | undefined): string | null {
    if (!stored) return null;
    if (!stored.startsWith(PREFIX)) return stored;
    const k = key();
    try {
        if (!k) throw new Error('DATA_ENCRYPTION_KEY is not set');
        const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
        const decipher = createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    } catch (err) {
        logger.error({ err: (err as Error).message }, 'A stored secret could not be decrypted');
        return null;
    }
}
