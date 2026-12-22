import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export const generateTotpSecret = () => Array.from(randomBytes(32), (b) => ALPHABET[b & 31]).join('');

function base32Decode(secret: string): Buffer {
    let bits = 0;
    let value = 0;
    const out: number[] = [];
    for (const char of secret) {
        value = ((value << 5) | ALPHABET.indexOf(char)) & 0xffff;
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            out.push((value >>> bits) & 0xff);
        }
    }
    return Buffer.from(out);
}

export const totpStep = (at = Date.now()) => Math.floor(at / 1000 / STEP_SECONDS);

/** RFC 6238 code (SHA-1, 6 digits, 30 seconds), the settings every authenticator app assumes. */
export function totpCode(secret: string, step: number): string {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
    const offset = mac[mac.length - 1] & 0x0f;
    return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The time step a code belongs to, allowing one step of clock drift either way; null if it matches none. */
export function matchTotp(secret: string, code: string): number | null {
    if (!/^\d{6}$/.test(code)) return null;
    const now = totpStep();
    for (const step of [now, now - 1, now + 1]) {
        if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
    }
    return null;
}
