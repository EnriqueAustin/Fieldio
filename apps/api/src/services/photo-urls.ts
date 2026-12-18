import { storageService } from './storage.service';
import { logger } from '../utils/logger';

interface StoredPhoto {
    url: string;
    thumbnailUrl?: string | null;
}

/**
 * Swaps a photo's stored URLs for short-lived signed ones. Photo URLs must go
 * through here before they leave the server: the bucket is private.
 */
export async function signPhotoUrls<T extends StoredPhoto>(photo: T, companyId: string): Promise<T> {
    try {
        const [url, thumbnailUrl] = await Promise.all([
            storageService.signedReadUrl(photo.url, companyId),
            photo.thumbnailUrl ? storageService.signedReadUrl(photo.thumbnailUrl, companyId) : photo.thumbnailUrl,
        ]);
        return Object.assign({}, photo, { url, thumbnailUrl });
    } catch (err) {
        logger.warn({ err: (err as Error).message }, 'Photo URL signing failed');
        return photo;
    }
}

export function signPhotoList<T extends StoredPhoto>(photos: T[], companyId: string): Promise<T[]> {
    return Promise.all(photos.map((p) => signPhotoUrls(p, companyId)));
}
