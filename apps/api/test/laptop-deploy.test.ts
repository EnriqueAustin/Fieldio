// Code changes for running behind a Cloudflare Tunnel on a laptop
// (docs/deploy/laptop-runbook.md): client IP header, storage warning at
// startup, and GET /health/storage.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { config, checkStorageConfig, parseEnv } from '../src/config/env';
import { clientIpFromHeader } from '../src/middleware/clientIp';
import { healthRouter, resetStorageHealthCache, STORAGE_CHECK_CACHE_MS } from '../src/routes/health';
import { storageService } from '../src/services/storage.service';

const baseEnv = () => ({
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://fieldio:fieldio@localhost:5432/fieldio',
    JWT_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    API_URL: 'http://localhost:3001',
    WEB_URL: 'http://localhost:3000',
});

describe('CLIENT_IP_HEADER setting', () => {
    it('is off when unset or blank', () => {
        expect(parseEnv(baseEnv() as any).CLIENT_IP_HEADER).toBeUndefined();
        expect(parseEnv({ ...baseEnv(), CLIENT_IP_HEADER: '  ' } as any).CLIENT_IP_HEADER).toBeUndefined();
    });

    it('accepts a header name, lower-cased', () => {
        expect(parseEnv({ ...baseEnv(), CLIENT_IP_HEADER: 'CF-Connecting-IP' } as any).CLIENT_IP_HEADER).toBe(
            'cf-connecting-ip',
        );
    });

    it('rejects something that is not a header name', () => {
        expect(() => parseEnv({ ...baseEnv(), CLIENT_IP_HEADER: 'cf connecting ip' } as any)).toThrow(/CLIENT_IP_HEADER/);
    });
});

describe('client IP from header', () => {
    const appWith = (header?: string) => {
        const app = express();
        app.set('trust proxy', 1);
        app.use(clientIpFromHeader(header));
        app.get('/ip', (req, res) => res.json({ ip: req.ip }));
        return app;
    };

    it('uses the configured header when it holds an IP', async () => {
        const res = await request(appWith('cf-connecting-ip'))
            .get('/ip')
            .set('X-Forwarded-For', '10.0.0.1')
            .set('CF-Connecting-IP', '41.13.2.9');
        expect(res.body.ip).toBe('41.13.2.9');
    });

    it('accepts IPv6', async () => {
        const res = await request(appWith('cf-connecting-ip')).get('/ip').set('CF-Connecting-IP', '2c0f:f4c0::1');
        expect(res.body.ip).toBe('2c0f:f4c0::1');
    });

    it('falls back to trust proxy when the header is missing or not an IP', async () => {
        const missing = await request(appWith('cf-connecting-ip')).get('/ip').set('X-Forwarded-For', '41.13.2.9');
        expect(missing.body.ip).toBe('41.13.2.9');
        const junk = await request(appWith('cf-connecting-ip'))
            .get('/ip')
            .set('X-Forwarded-For', '41.13.2.9')
            .set('CF-Connecting-IP', 'not-an-ip');
        expect(junk.body.ip).toBe('41.13.2.9');
    });

    it('ignores the header when no header is configured', async () => {
        const res = await request(appWith(undefined))
            .get('/ip')
            .set('X-Forwarded-For', '41.13.2.9')
            .set('CF-Connecting-IP', '1.2.3.4');
        expect(res.body.ip).toBe('41.13.2.9');
    });
});

describe('storage warning at startup', () => {
    const full = { S3_BUCKET: 'fieldio-files', S3_ACCESS_KEY_ID: 'key', S3_SECRET_ACCESS_KEY: 'secret' };

    it('warns in production when storage is missing', () => {
        const msg = checkStorageConfig({ NODE_ENV: 'production' });
        expect(msg).toMatch(/Object storage is not configured/);
        expect(msg).toMatch(/S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY/);
    });

    it('names only the missing settings', () => {
        const msg = checkStorageConfig({ NODE_ENV: 'production', ...full, S3_SECRET_ACCESS_KEY: ' ' });
        expect(msg).toMatch(/missing S3_SECRET_ACCESS_KEY\)/);
    });

    it('is quiet when storage is set, and outside production', () => {
        expect(checkStorageConfig({ NODE_ENV: 'production', ...full })).toBeNull();
        expect(checkStorageConfig({ NODE_ENV: 'development' })).toBeNull();
    });
});

describe('GET /health/storage', () => {
    const S3_KEYS = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;
    const saved = Object.fromEntries(S3_KEYS.map((k) => [k, config[k]]));
    const app = express();
    app.use('/health', healthRouter);

    beforeEach(() => {
        resetStorageHealthCache();
        Object.assign(config, { S3_BUCKET: 'fieldio-files', S3_ACCESS_KEY_ID: 'key', S3_SECRET_ACCESS_KEY: 'secret' });
    });

    afterEach(() => {
        Object.assign(config, saved);
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('says not_configured without S3 settings, without calling the bucket', async () => {
        Object.assign(config, { S3_BUCKET: undefined });
        const spy = vi.spyOn(storageService, 'checkReachable');
        const res = await request(app).get('/health/storage');
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ status: 'error', storage: 'not_configured' });
        expect(spy).not.toHaveBeenCalled();
    });

    it('says ok when the bucket answers', async () => {
        vi.spyOn(storageService, 'checkReachable').mockResolvedValue(undefined);
        const res = await request(app).get('/health/storage');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ok', storage: 'ok' });
    });

    it('says unreachable without leaking the error', async () => {
        vi.spyOn(storageService, 'checkReachable').mockRejectedValue(new Error('AccessDenied: secret details'));
        const res = await request(app).get('/health/storage');
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ status: 'error', storage: 'unreachable' });
        expect(JSON.stringify(res.body)).not.toMatch(/secret/);
    });

    it('reuses a result for the cache window, then checks again', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const spy = vi.spyOn(storageService, 'checkReachable').mockResolvedValue(undefined);
        await request(app).get('/health/storage');
        await request(app).get('/health/storage');
        expect(spy).toHaveBeenCalledTimes(1);
        vi.setSystemTime(Date.now() + STORAGE_CHECK_CACHE_MS);
        await request(app).get('/health/storage');
        expect(spy).toHaveBeenCalledTimes(2);
    });
});
