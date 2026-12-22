import { StatusCodes } from 'http-status-codes';
import { config } from '../config/env';
import { AppError } from '../middleware/error';

const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const isImageDataUrl = (value: string) => IMAGE_DATA_URL.test(value);

const storageBases = () => {
    if (!config.S3_BUCKET) return [];
    const slash = (url: string) => `${url.replace(/\/+$/, '')}/`;
    return [
        config.S3_PUBLIC_URL && slash(config.S3_PUBLIC_URL),
        config.S3_ENDPOINT
            ? `${slash(config.S3_ENDPOINT)}${config.S3_BUCKET}/`
            : `https://${config.S3_BUCKET}.s3.${config.S3_REGION}.amazonaws.com/`,
    ].filter((base): base is string => Boolean(base));
};

/** The URL without its query if it points at this company's own files in our storage, else null. */
export function ownStoredFileUrl(value: unknown, companyId: string): string | null {
    if (typeof value !== 'string') return null;
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }
    if (url.username || url.password) return null;
    const owned = storageBases().some((raw) => {
        const base = new URL(raw);
        return url.origin === base.origin && url.pathname.startsWith(`${base.pathname}companies/${companyId}/`);
    });
    return owned ? `${url.origin}${url.pathname}` : null;
}

export function assertStoredFileUrl(value: unknown, companyId: string): string {
    const url = ownStoredFileUrl(value, companyId);
    if (!url) throw new AppError('Files must be uploaded to Fieldio, not linked from elsewhere', StatusCodes.BAD_REQUEST);
    return url;
}

/** A drawn signature, or one already uploaded to our storage. */
export function assertSignatureSource(value: string, companyId: string): string {
    return isImageDataUrl(value) ? value : assertStoredFileUrl(value, companyId);
}
