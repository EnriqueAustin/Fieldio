import { Request, Response } from 'express';
import { z } from 'zod';
import { StatusCodes } from 'http-status-codes';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { storageService, isStorageConfigured } from '../../services/storage.service';
import { signPhotoList, signPhotoUrls } from '../../services/photo-urls';
import { socketService } from '../../services/socket.service';
import { fieldAccess } from './field-access';
import { markupSchema, photoTagSchema, renderMarkup } from './photo-markup';
import { readAnswers } from '../digital-forms/submission-meta';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const MAX_PHOTO_SIZE = 15 * 1024 * 1024; // 15 MB

const IMAGE_SIGNATURES: Array<{ mime: string; bytes: number[] }> = [
    { mime: 'image/jpeg', bytes: [0xFF, 0xD8, 0xFF] },
    { mime: 'image/png', bytes: [0x89, 0x50, 0x4E, 0x47] },
    { mime: 'image/webp', bytes: [0x52, 0x49, 0x46, 0x46] },
];

function validateImageMagicBytes(buffer: Buffer): boolean {
    return IMAGE_SIGNATURES.some(({ bytes }) =>
        bytes.every((byte, i) => buffer.length > i && buffer[i] === byte)
    );
}

/** Office roles may work on any job's photos; a technician only on jobs they are assigned to. */
async function assertCanWorkOnJob(req: Request, job: { id: string; companyId: string; techId: string | null; vanId: string | null }) {
    if (req.user!.role !== 'TECHNICIAN') return;
    if (!(await fieldAccess(job, job.companyId, req.user!.userId))) {
        throw new AppError('This job is no longer assigned to you', StatusCodes.FORBIDDEN);
    }
}

async function findPhotoWithJob(req: Request) {
    const photo = await prisma.jobPhoto.findFirst({
        where: { id: req.params.photoId, companyId: req.user!.companyId },
    });
    if (!photo) throw new AppError('Photo not found', StatusCodes.NOT_FOUND);
    const job = await prisma.job.findFirst({
        where: { id: photo.jobId, companyId: req.user!.companyId },
        select: { id: true, companyId: true, techId: true, vanId: true },
    });
    if (!job) throw new AppError('Photo not found', StatusCodes.NOT_FOUND);
    await assertCanWorkOnJob(req, job);
    return { photo, job };
}

/** A photo cited in a filed form or CoC is part of that record, so it must stay. */
async function isCitedByForm(photo: { id: string; jobId: string; companyId: string }) {
    const submissions = await prisma.digitalFormSubmission.findMany({
        where: { jobId: photo.jobId, companyId: photo.companyId },
        select: { data: true },
    });
    return submissions.some((s) =>
        Object.values(readAnswers(s.data)).some(
            (answer) =>
                Array.isArray(answer) &&
                answer.some((p) => typeof p === 'object' && p !== null && (p as { photoId?: unknown }).photoId === photo.id),
        ),
    );
}

export const jobPhotosController = {
    list: async (req: Request, res: Response) => {
        const job = await prisma.job.findFirst({
            where: { id: req.params.jobId, companyId: req.user!.companyId },
            select: { id: true, companyId: true, techId: true, vanId: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        await assertCanWorkOnJob(req, job);

        const photos = await prisma.jobPhoto.findMany({
            where: { jobId: job.id, companyId: job.companyId },
            orderBy: { createdAt: 'desc' },
        });
        res.json({ status: 'success', data: { photos: await signPhotoList(photos, job.companyId) } });
    },

    upload: async (req: Request, res: Response) => {
        const file = (req as any).file as Express.Multer.File | undefined;
        if (!file) throw new AppError('No file provided', StatusCodes.BAD_REQUEST);
        if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
            throw new AppError('Only JPEG, PNG, WebP, and HEIC images are accepted', StatusCodes.BAD_REQUEST);
        }
        if (file.size > MAX_PHOTO_SIZE) {
            throw new AppError('File too large (max 15 MB)', StatusCodes.BAD_REQUEST);
        }
        if (!validateImageMagicBytes(file.buffer)) {
            throw new AppError('File content does not match an image format', StatusCodes.BAD_REQUEST);
        }

        const tag = photoTagSchema.optional().catch(null).parse(req.body?.tag || null);

        const job = await prisma.job.findFirst({
            where: { id: req.params.jobId, companyId: req.user!.companyId },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        await assertCanWorkOnJob(req, job);
        if (!isStorageConfigured()) {
            throw new AppError(
                'Photo storage is not configured on this server',
                StatusCodes.SERVICE_UNAVAILABLE
            );
        }

        const uploaded = await storageService.uploadJobPhoto({
            companyId: job.companyId,
            jobId: job.id,
            buffer: file.buffer,
            contentType: file.mimetype,
        });

        const photo = await prisma.jobPhoto.create({
            data: {
                jobId: job.id,
                companyId: job.companyId,
                url: uploaded.url,
                thumbnailUrl: uploaded.thumbnailUrl,
                caption: (req.body?.caption as string) || null,
                tag: tag ?? null,
                uploadedById: req.user!.userId,
            },
        });

        const signed = await signPhotoUrls(photo, job.companyId);
        socketService.emitToCompany(job.companyId, 'job:photo:added', { jobId: job.id, photo: signed });

        res.status(StatusCodes.CREATED).json({ status: 'success', data: { photo: signed } });
    },

    setTag: async (req: Request, res: Response) => {
        const { tag } = z.object({ tag: photoTagSchema }).parse(req.body ?? {});
        const { photo } = await findPhotoWithJob(req);
        const updated = await prisma.jobPhoto.update({ where: { id: photo.id }, data: { tag } });
        res.json({ status: 'success', data: { photo: await signPhotoUrls(updated, updated.companyId) } });
    },

    /** Saves a marked-up copy as a new photo; the original is kept untouched. */
    markup: async (req: Request, res: Response) => {
        const markup = markupSchema.parse(req.body ?? {});
        const { photo, job } = await findPhotoWithJob(req);
        if (!isStorageConfigured()) {
            throw new AppError('Photo storage is not configured on this server', StatusCodes.SERVICE_UNAVAILABLE);
        }
        const originalUrl = await storageService.signedReadUrl(photo.url, photo.companyId);
        const original = await fetch(originalUrl, { signal: AbortSignal.timeout(15_000) });
        if (!original.ok) throw new AppError('Could not load the original photo', StatusCodes.BAD_GATEWAY);
        const drawn = await renderMarkup(Buffer.from(await original.arrayBuffer()), markup);

        const uploaded = await storageService.uploadJobPhoto({
            companyId: job.companyId,
            jobId: job.id,
            buffer: drawn,
            contentType: 'image/jpeg',
        });
        const created = await prisma.jobPhoto.create({
            data: {
                jobId: job.id,
                companyId: job.companyId,
                url: uploaded.url,
                thumbnailUrl: uploaded.thumbnailUrl,
                caption: photo.caption,
                tag: photo.tag,
                markedUpFromId: photo.id,
                uploadedById: req.user!.userId,
            },
        });
        const signed = await signPhotoUrls(created, job.companyId);
        socketService.emitToCompany(job.companyId, 'job:photo:added', { jobId: job.id, photo: signed });
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { photo: signed } });
    },

    remove: async (req: Request, res: Response) => {
        const { photo } = await findPhotoWithJob(req);
        if (req.user!.role === 'TECHNICIAN' && photo.uploadedById !== req.user!.userId) {
            throw new AppError('You can only delete photos you took', StatusCodes.FORBIDDEN);
        }
        if (await isCitedByForm(photo)) {
            throw new AppError('This photo is part of a submitted form or certificate and cannot be deleted', StatusCodes.CONFLICT);
        }
        await prisma.jobPhoto.delete({ where: { id: photo.id } });
        res.status(StatusCodes.NO_CONTENT).send();
    },
};
