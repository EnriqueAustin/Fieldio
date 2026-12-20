import { Router } from 'express';
import { StatusCodes } from 'http-status-codes';
import { prisma } from '@fieldio/database';
import { isStorageConfigured, storageService } from '../services/storage.service';
import { logger } from '../utils/logger';

export const healthRouter = Router();

healthRouter.get('/', (req, res) => {
    res.status(StatusCodes.OK).json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        service: 'api'
    });
});

healthRouter.get('/db', async (req, res, next) => {
    try {
        // Public endpoint: prove the DB answers without leaking any (cross-tenant) data.
        await prisma.$queryRaw`SELECT 1`;
        res.status(StatusCodes.OK).json({ status: 'ok', db: 'ok' });
    } catch (err) {
        next(err);
    }
});

/**
 * Each real check is one bucket listing, which object stores bill per request,
 * so a result is reused for this long. An uptime monitor every 5 minutes, or
 * anyone hammering the public URL, costs at most one listing per window.
 */
export const STORAGE_CHECK_CACHE_MS = 30_000;
let lastStorageCheck: { at: number; ok: boolean } | null = null;

/** Test hook: forget the cached storage result. */
export const resetStorageHealthCache = () => {
    lastStorageCheck = null;
};

// Public endpoint for uptime monitors: proves photo/file storage answers with
// our keys. Says only ok / not_configured / unreachable, never why.
healthRouter.get('/storage', async (req, res) => {
    if (!isStorageConfigured()) {
        res.status(StatusCodes.SERVICE_UNAVAILABLE).json({ status: 'error', storage: 'not_configured' });
        return;
    }
    const now = Date.now();
    if (!lastStorageCheck || now - lastStorageCheck.at >= STORAGE_CHECK_CACHE_MS) {
        try {
            await storageService.checkReachable();
            lastStorageCheck = { at: now, ok: true };
        } catch (err) {
            logger.warn({ err }, 'Storage health check failed');
            lastStorageCheck = { at: now, ok: false };
        }
    }
    if (lastStorageCheck.ok) {
        res.status(StatusCodes.OK).json({ status: 'ok', storage: 'ok' });
    } else {
        res.status(StatusCodes.SERVICE_UNAVAILABLE).json({ status: 'error', storage: 'unreachable' });
    }
});
