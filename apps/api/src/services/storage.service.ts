import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'crypto';
import sharp from 'sharp';
import { config } from '../config/env';

let s3: S3Client | null = null;

export const isStorageConfigured = () =>
    Boolean(config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY);

const getClient = (): S3Client => {
    if (!isStorageConfigured()) {
        throw new Error('Object storage is not configured (S3_* env vars)');
    }
    if (!s3) {
        s3 = new S3Client({
            region: config.S3_REGION,
            endpoint: config.S3_ENDPOINT,
            forcePathStyle: Boolean(config.S3_ENDPOINT),
            credentials: {
                accessKeyId: config.S3_ACCESS_KEY_ID!,
                secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
            },
        });
    }
    return s3;
};

const publicUrl = (key: string) => {
    if (config.S3_PUBLIC_URL) return `${config.S3_PUBLIC_URL.replace(/\/$/, '')}/${key}`;
    if (config.S3_ENDPOINT)
        return `${config.S3_ENDPOINT.replace(/\/$/, '')}/${config.S3_BUCKET}/${key}`;
    return `https://${config.S3_BUCKET}.s3.${config.S3_REGION}.amazonaws.com/${key}`;
};

/** Short enough that a leaked link soon dies, long enough to cover a page that stays open. */
export const READ_URL_TTL_SECONDS = 60 * 60;

/**
 * The object key inside a stored URL. Read from the path rather than a fixed
 * prefix so rows written under an earlier S3_PUBLIC_URL or endpoint still resolve.
 */
export const objectKeyFromUrl = (url: string): string | null => {
    let path: string;
    try {
        path = new URL(url).pathname;
    } catch {
        return null;
    }
    const at = path.indexOf('/companies/');
    return at >= 0 ? decodeURIComponent(path.slice(at + 1)) : null;
};

export const storageService = {
    /**
     * Upload an image buffer + generate a thumbnail. Strips EXIF.
     */
    uploadJobPhoto: async (params: {
        companyId: string;
        jobId: string;
        buffer: Buffer;
        contentType: string;
    }) => {
        const client = getClient();
        const id = crypto.randomBytes(8).toString('hex');
        const baseKey = `companies/${params.companyId}/jobs/${params.jobId}/${id}`;

        const cleaned = await sharp(params.buffer).rotate().jpeg({ quality: 85 }).toBuffer();
        const thumb = await sharp(params.buffer)
            .rotate()
            .resize(400, 400, { fit: 'inside' })
            .jpeg({ quality: 75 })
            .toBuffer();

        const fullKey = `${baseKey}.jpg`;
        const thumbKey = `${baseKey}-thumb.jpg`;

        await client.send(
            new PutObjectCommand({
                Bucket: config.S3_BUCKET!,
                Key: fullKey,
                Body: cleaned,
                ContentType: 'image/jpeg',
            })
        );
        await client.send(
            new PutObjectCommand({
                Bucket: config.S3_BUCKET!,
                Key: thumbKey,
                Body: thumb,
                ContentType: 'image/jpeg',
            })
        );

        return { url: publicUrl(fullKey), thumbnailUrl: publicUrl(thumbKey), key: fullKey };
    },

    /**
     * Proves the bucket answers with our keys, for GET /health/storage. Lists at
     * most one key (an object-level permission, so an R2 token scoped to the
     * bucket passes) and returns nothing from the bucket.
     */
    checkReachable: async (timeoutMs = 5000) => {
        const client = getClient();
        await client.send(new ListObjectsV2Command({ Bucket: config.S3_BUCKET!, MaxKeys: 1 }), {
            abortSignal: AbortSignal.timeout(timeoutMs),
        });
    },

    presignGet: async (key: string, expiresInSeconds = 3600) => {
        const client = getClient();
        return getSignedUrl(
            client,
            new GetObjectCommand({ Bucket: config.S3_BUCKET!, Key: key }),
            { expiresIn: expiresInSeconds }
        );
    },

    /**
     * A short-lived signed URL for an object we stored. Without storage configured,
     * or for a URL outside the company's own prefix, the stored URL is returned as-is.
     */
    signedReadUrl: async (storedUrl: string, companyId: string, expiresInSeconds = READ_URL_TTL_SECONDS) => {
        if (!isStorageConfigured()) return storedUrl;
        const key = objectKeyFromUrl(storedUrl);
        if (!key || !key.startsWith(`companies/${companyId}/`)) return storedUrl;
        return storageService.presignGet(key, expiresInSeconds);
    },

    deleteObject: async (key: string) => {
        const client = getClient();
        await client.send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET!, Key: key }));
    },

    uploadSignature: async (params: {
        companyId: string;
        entityType: 'job' | 'estimate';
        entityId: string;
        dataUrl: string;
    }) => {
        const client = getClient();
        const matches = params.dataUrl.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/);
        if (!matches) throw new Error('Invalid signature data URL format');

        const ext = matches[1] === 'jpeg' ? 'jpg' : matches[1];
        const buffer = Buffer.from(matches[2], 'base64');
        const id = crypto.randomBytes(8).toString('hex');
        const key = `companies/${params.companyId}/signatures/${params.entityType}/${params.entityId}/${id}.${ext}`;

        await client.send(
            new PutObjectCommand({
                Bucket: config.S3_BUCKET!,
                Key: key,
                Body: buffer,
                ContentType: `image/${matches[1]}`,
            })
        );

        return { url: publicUrl(key), key };
    },

    /** Upload an arbitrary file buffer (e.g. PDF) under a chosen folder. */
    uploadBuffer: async (params: {
        companyId: string;
        folder: string;
        fileName: string;
        buffer: Buffer;
        contentType: string;
    }) => {
        const client = getClient();
        const id = crypto.randomBytes(6).toString('hex');
        const key = `companies/${params.companyId}/${params.folder}/${id}-${params.fileName}`;
        await client.send(
            new PutObjectCommand({
                Bucket: config.S3_BUCKET!,
                Key: key,
                Body: params.buffer,
                ContentType: params.contentType,
            })
        );
        return { url: publicUrl(key), key };
    },
};
