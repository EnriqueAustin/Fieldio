import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { assertOwned, type OwnedRefs } from '../../utils/ownership';
import { isStorageConfigured, storageService } from '../../services/storage.service';
import { assertStoredFileUrl } from '../../services/stored-file';
import { signPhotoList, signPhotoUrls } from '../../services/photo-urls';
import { isAssignedToJob } from '../tracking/job-location';

/** Job files are limited to PDFs and photos, identified by their bytes rather than the client's claim. */
export function sniffDocumentType(buf: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' | null {
    if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
}

const safeFileName = (name: string) =>
    (name.normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_').slice(-80) || 'file').replace(/^\.+/, '');

const JOB_DOC_SELECT = {
    id: true,
    name: true,
    url: true,
    contentType: true,
    sizeBytes: true,
    category: true,
    visibleToTech: true,
    createdAt: true,
} as const;

type EntityType = 'CUSTOMER' | 'PROPERTY' | 'JOB' | 'ASSET' | 'ESTIMATE' | 'INVOICE';

const ENTITY_REF: Record<EntityType, keyof OwnedRefs> = {
    CUSTOMER: 'customerId',
    PROPERTY: 'propertyId',
    JOB: 'jobId',
    ASSET: 'propertyAssetId',
    ESTIMATE: 'estimateId',
    INVOICE: 'invoiceId',
};

export const documentsService = {
    list: async (companyId: string, entityType: EntityType, entityId: string) => {
        const docs = await prisma.documentFile.findMany({
            where: { companyId, entityType, entityId },
            orderBy: { createdAt: 'desc' },
        });
        return signPhotoList(docs, companyId);
    },

    create: async (
        companyId: string,
        userId: string,
        input: {
            entityType: EntityType;
            entityId: string;
            name: string;
            url: string;
            contentType?: string;
            sizeBytes?: number;
            category?: string;
        }
    ) => {
        if (!input.entityId || !Object.hasOwn(ENTITY_REF, input.entityType)) {
            throw new AppError('Choose what this document belongs to', StatusCodes.BAD_REQUEST);
        }
        await assertOwned(companyId, { [ENTITY_REF[input.entityType]]: input.entityId });
        const url = assertStoredFileUrl(input.url, companyId);

        let customerId: string | undefined;
        let jobId: string | undefined;
        if (input.entityType === 'CUSTOMER') customerId = input.entityId;
        if (input.entityType === 'JOB') {
            jobId = input.entityId;
            const job = await prisma.job.findFirst({ where: { id: input.entityId, companyId } });
            if (job) customerId = job.customerId;
        }
        if (input.entityType === 'PROPERTY') {
            const prop = await prisma.property.findFirst({ where: { id: input.entityId, companyId } });
            if (prop) customerId = prop.customerId;
        }
        return prisma.documentFile.create({
            data: {
                companyId,
                uploadedById: userId,
                entityType: input.entityType,
                entityId: input.entityId,
                customerId,
                jobId,
                name: input.name,
                url,
                contentType: input.contentType,
                sizeBytes: input.sizeBytes,
                category: input.category,
            },
        });
    },

    /** Files on a job. Technicians get only the ones marked visible, and only on jobs they work. */
    listForJob: async (companyId: string, jobId: string, user: { userId: string; role: string }) => {
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { companyId: true, techId: true, vanId: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        const isTech = user.role === 'TECHNICIAN';
        if (isTech && !(await isAssignedToJob(job, user.userId))) {
            throw new AppError('You are not assigned to this job', StatusCodes.FORBIDDEN);
        }
        const docs = await prisma.documentFile.findMany({
            where: { companyId, entityType: 'JOB', entityId: jobId, ...(isTech ? { visibleToTech: true } : {}) },
            select: JOB_DOC_SELECT,
            orderBy: { createdAt: 'desc' },
        });
        return signPhotoList(docs, companyId);
    },

    uploadJobFile: async (
        companyId: string,
        userId: string,
        jobId: string,
        file: { buffer: Buffer; originalname: string } | undefined,
        opts: { name?: string; visibleToTech?: boolean },
    ) => {
        if (!file) throw new AppError('Choose a file to upload', StatusCodes.BAD_REQUEST);
        const contentType = sniffDocumentType(file.buffer);
        if (!contentType) throw new AppError('Only PDF, JPEG, PNG or WebP files can be attached', StatusCodes.BAD_REQUEST);
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { id: true, customerId: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        if (!isStorageConfigured()) {
            throw new AppError('File storage is not set up yet, so files cannot be attached', StatusCodes.SERVICE_UNAVAILABLE);
        }
        const stored = await storageService.uploadBuffer({
            companyId,
            folder: `jobs/${jobId}/documents`,
            fileName: safeFileName(file.originalname),
            buffer: file.buffer,
            contentType,
        });
        const doc = await prisma.documentFile.create({
            data: {
                companyId,
                uploadedById: userId,
                entityType: 'JOB',
                entityId: jobId,
                jobId,
                customerId: job.customerId,
                name: (opts.name?.trim() || file.originalname).slice(0, 200),
                url: stored.url,
                contentType,
                sizeBytes: file.buffer.length,
                visibleToTech: opts.visibleToTech ?? true,
            },
            select: JOB_DOC_SELECT,
        });
        return signPhotoUrls(doc, companyId);
    },

    setVisibleToTech: async (companyId: string, id: string, visibleToTech: boolean) => {
        const { count } = await prisma.documentFile.updateMany({ where: { id, companyId }, data: { visibleToTech } });
        if (!count) throw new AppError('Document not found', StatusCodes.NOT_FOUND);
        const doc = await prisma.documentFile.findFirst({ where: { id, companyId }, select: JOB_DOC_SELECT });
        return doc && signPhotoUrls(doc, companyId);
    },

    delete: async (id: string, companyId: string) => {
        const existing = await prisma.documentFile.findFirst({ where: { id, companyId } });
        if (!existing) throw new AppError('Document not found', StatusCodes.NOT_FOUND);
        await prisma.documentFile.delete({ where: { id } });
    },
};
