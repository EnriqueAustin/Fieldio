import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { companyService, companyViewForRole } from './company.service';
import { storageService, isStorageConfigured } from '../../services/storage.service';
import { signStoredUrl } from '../../services/photo-urls';
import { AppError } from '../../middleware/error';

export const companyController = {
    getMe: async (req: Request, res: Response) => {
        const company = await companyService.getOne(req.user!.companyId);
        res.status(StatusCodes.OK).json({
            status: 'success',
            data: { company: company ? companyViewForRole(company, req.user!.role) : null },
        });
    },

    updateMe: async (req: Request, res: Response) => {
        const company = await companyService.update(req.user!.companyId, req.body);
        res.status(StatusCodes.OK).json({
            status: 'success',
            data: { company: companyViewForRole(company, req.user!.role) },
        });
    },

    getXeroConnections: async (req: Request, res: Response) => {
        const connections = await companyService.getXeroConnections(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { connections } });
    },

    upsertXeroConnection: async (req: Request, res: Response) => {
        const connection = await companyService.upsertXeroConnection(req.user!.companyId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data: { connection } });
    },

    uploadSignature: async (req: Request, res: Response) => {
        if (!isStorageConfigured()) {
            throw new AppError('Storage not configured', StatusCodes.SERVICE_UNAVAILABLE);
        }
        const { dataUrl, entityType, entityId } = req.body;
        if (!dataUrl || !entityType || !entityId) {
            throw new AppError('dataUrl, entityType, and entityId are required', StatusCodes.BAD_REQUEST);
        }
        const result = await storageService.uploadSignature({
            companyId: req.user!.companyId,
            entityType,
            entityId,
            dataUrl,
        });
        // `url` is a short-lived link for display; store `key` (or this URL, whose path holds the key), never rely on it lasting.
        const url = await signStoredUrl(result.url, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { ...result, url } });
    },
};
