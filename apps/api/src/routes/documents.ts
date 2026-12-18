import { Router, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { StatusCodes } from 'http-status-codes';
import { documentsService } from '../modules/documents/documents.service';
import { requireUser, restrictTo } from '../middleware/auth';
import { catchAsync } from '../utils/catchAsync';

export const documentsRouter = Router();
documentsRouter.use(requireUser);

// Document listing has no per-entity ownership check, so keep it off technician tokens —
// office roles only. (Tech screens never call GET /documents.)
documentsRouter.get('/', restrictTo('ADMIN', 'OFFICE', 'DISPATCHER', 'CSR', 'SALES', 'ACCOUNTANT'), catchAsync(async (req: Request, res: Response) => {
    const entityType = req.query.entityType as any;
    const entityId = req.query.entityId as string;
    if (!entityType || !entityId) {
        res.status(StatusCodes.BAD_REQUEST).json({ status: 'error', message: 'entityType and entityId required' });
        return;
    }
    const documents = await documentsService.list(req.user!.companyId, entityType, entityId);
    res.status(StatusCodes.OK).json({ status: 'success', data: { documents } });
}));

const OFFICE_WRITE = ['ADMIN', 'OFFICE', 'DISPATCHER', 'CSR'] as const;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

documentsRouter.get('/jobs/:jobId', catchAsync(async (req: Request, res: Response) => {
    const documents = await documentsService.listForJob(req.user!.companyId, req.params.jobId, req.user!);
    res.status(StatusCodes.OK).json({ status: 'success', data: { documents } });
}));

documentsRouter.post('/jobs/:jobId', restrictTo(...OFFICE_WRITE), upload.single('file'), catchAsync(async (req: Request, res: Response) => {
    const opts = z.object({
        name: z.string().max(200).optional(),
        visibleToTech: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
    }).parse(req.body ?? {});
    const document = await documentsService.uploadJobFile(req.user!.companyId, req.user!.userId, req.params.jobId, req.file, opts);
    res.status(StatusCodes.CREATED).json({ status: 'success', data: { document } });
}));

documentsRouter.patch('/:id', restrictTo(...OFFICE_WRITE), catchAsync(async (req: Request, res: Response) => {
    const { visibleToTech } = z.object({ visibleToTech: z.boolean() }).parse(req.body ?? {});
    const document = await documentsService.setVisibleToTech(req.user!.companyId, req.params.id, visibleToTech);
    res.status(StatusCodes.OK).json({ status: 'success', data: { document } });
}));

documentsRouter.post('/', restrictTo('ADMIN', 'OFFICE', 'DISPATCHER', 'TECHNICIAN', 'CSR', 'SALES', 'ACCOUNTANT'), catchAsync(async (req: Request, res: Response) => {
    const doc = await documentsService.create(req.user!.companyId, req.user!.userId, req.body);
    res.status(StatusCodes.CREATED).json({ status: 'success', data: { document: doc } });
}));

documentsRouter.delete('/:id', restrictTo('ADMIN', 'OFFICE'), catchAsync(async (req: Request, res: Response) => {
    await documentsService.delete(req.params.id, req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: 'success' });
}));
