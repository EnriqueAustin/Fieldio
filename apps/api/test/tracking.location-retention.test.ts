// POPIA: technician location history is kept for LOCATION_RETENTION_DAYS
// (default 90) and deleted daily by modules/tracking/location-retention.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

vi.mock('../src/services/socket.service', () => ({
    socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { config, parseEnv } from '../src/config/env';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { trackingRouter } from '../src/routes/tracking';
import {
    DEFAULT_LOCATION_RETENTION_DAYS,
    locationRetentionDays,
    purgeOldLocationPings,
} from '../src/modules/tracking/location-retention';

const DAY_MS = 24 * 60 * 60 * 1000;
const COMPANY = 'company_1';
const OTHER_COMPANY = 'company_2';
const TECH = 'tech_1';

const daysAgo = (d: number) => new Date(Date.now() - d * DAY_MS);

let seq = 0;
const seedPing = (ageDays: number, extra: Record<string, unknown> = {}) => {
    const id = `ping_${++seq}`;
    fakePrisma.userLocationPing.seed([
        { id, userId: TECH, companyId: COMPANY, lat: -33.9, lng: 18.4, accuracy: 10, createdAt: daysAgo(ageDays), ...extra },
    ]);
    return id;
};

const remainingIds = async () =>
    (await fakePrisma.userLocationPing.findMany({ select: { id: true } })).map((r: { id: string }) => r.id).sort();

beforeEach(() => {
    fakePrisma.$reset();
    seq = 0;
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('LOCATION_RETENTION_DAYS setting', () => {
    const baseEnv = () => ({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://fieldio:fieldio@localhost:5432/fieldio',
        JWT_SECRET: 'a'.repeat(40),
        JWT_REFRESH_SECRET: 'b'.repeat(40),
        API_URL: 'http://localhost:3001',
        WEB_URL: 'http://localhost:3000',
    });

    it('defaults to 90 days when unset or blank', () => {
        expect(parseEnv(baseEnv() as any).LOCATION_RETENTION_DAYS).toBe(90);
        expect(parseEnv({ ...baseEnv(), LOCATION_RETENTION_DAYS: '' } as any).LOCATION_RETENTION_DAYS).toBe(90);
        expect(DEFAULT_LOCATION_RETENTION_DAYS).toBe(90);
    });

    it('accepts a whole number of days', () => {
        expect(parseEnv({ ...baseEnv(), LOCATION_RETENTION_DAYS: '30' } as any).LOCATION_RETENTION_DAYS).toBe(30);
    });

    it('refuses zero, negative and fractional values', () => {
        for (const bad of ['0', '-5', '1.5', 'ninety']) {
            expect(() => parseEnv({ ...baseEnv(), LOCATION_RETENTION_DAYS: bad } as any)).toThrow(/LOCATION_RETENTION_DAYS/);
        }
    });

    it('is what the clean-up uses, falling back to 90 when config has no value', () => {
        const original = config.LOCATION_RETENTION_DAYS;
        try {
            (config as any).LOCATION_RETENTION_DAYS = 30;
            expect(locationRetentionDays()).toBe(30);
            (config as any).LOCATION_RETENTION_DAYS = undefined;
            expect(locationRetentionDays()).toBe(90);
        } finally {
            (config as any).LOCATION_RETENTION_DAYS = original;
        }
    });
});

describe('purgeOldLocationPings', () => {
    it('deletes pings older than 90 days and keeps newer ones, across companies', async () => {
        const old = seedPing(91);
        const veryOld = seedPing(400, { companyId: OTHER_COMPANY, userId: 'tech_9' });
        const recent = seedPing(1);
        const nearCutoff = seedPing(89.9);

        const deleted = await purgeOldLocationPings();

        expect(deleted).toBe(2);
        const left = await remainingIds();
        expect(left).toEqual([recent, nearCutoff].sort());
        expect(left).not.toContain(old);
        expect(left).not.toContain(veryOld);
    });

    it('uses the retention days it is given', async () => {
        const tenDays = seedPing(10);
        const today = seedPing(0.1);

        expect(await purgeOldLocationPings(7)).toBe(1);
        expect(await remainingIds()).toEqual([today]);
        expect(await remainingIds()).not.toContain(tenDays);
    });

    it('does nothing when no ping is old enough', async () => {
        seedPing(5);
        const deleteMany = vi.spyOn(fakePrisma.userLocationPing, 'deleteMany');
        expect(await purgeOldLocationPings()).toBe(0);
        expect(deleteMany).not.toHaveBeenCalled();
    });

    it('deletes a backlog in small batches, oldest first, never in one statement', async () => {
        // The in-memory fake ignores take/orderBy; honour them so batching is real.
        const table = fakePrisma.userLocationPing;
        const realFindMany = table.findMany.bind(table);
        const findMany = vi.spyOn(table, 'findMany').mockImplementation(async (args: any = {}) => {
            const rows = await realFindMany({ ...args, select: { id: true, createdAt: true } });
            rows.sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime());
            return rows.slice(0, args.take ?? rows.length).map((r: any) => ({ id: r.id }));
        });
        const deleteMany = vi.spyOn(table, 'deleteMany');

        const oldIds = [100, 120, 140, 160, 180].map((d) => seedPing(d));
        const kept = seedPing(3);

        expect(await purgeOldLocationPings(90, 2)).toBe(5);
        // remainingIds() reads through the same spy, so take the purge's reads first.
        const purgeReads = [...findMany.mock.calls] as any[];

        expect(purgeReads).toHaveLength(3);
        expect(await remainingIds()).toEqual([kept]);
        // 2 + 2 + 1: three deletes, each limited to one batch of ids.
        expect(deleteMany).toHaveBeenCalledTimes(3);
        for (const [args] of deleteMany.mock.calls as any[]) {
            expect(args.where.id.in.length).toBeLessThanOrEqual(2);
        }
        // The first batch is the oldest pings.
        expect((deleteMany.mock.calls[0] as any)[0].where.id.in.sort()).toEqual([oldIds[3], oldIds[4]].sort());
        // Each read asks for the oldest rows past the cutoff, one batch at a time.
        for (const [args] of purgeReads) {
            expect(args.take).toBe(2);
            expect(args.orderBy).toEqual({ createdAt: 'asc' });
            expect(args.where.createdAt.lt).toBeInstanceOf(Date);
        }
    });
});

describe('route playback after the clean-up', () => {
    const buildApp = (): Express => {
        const app = express();
        app.use(express.json());
        app.use(deserializeUser);
        app.use('/tracking', trackingRouter);
        app.use(errorHandler);
        return app;
    };
    const app = buildApp();
    const asAdmin = () => authHeader({ role: 'ADMIN', companyId: COMPANY, userId: 'admin_1' });
    const dayStr = (d: Date) => d.toISOString().slice(0, 10);

    it('says when a day is older than the retention period, and still lists its jobs', async () => {
        const oldDay = daysAgo(120);
        fakePrisma.job.seed([
            {
                id: 'job_old',
                companyId: COMPANY,
                techId: TECH,
                status: 'COMPLETED',
                title: 'Geyser replacement',
                customer: { name: 'Jacobs' },
                property: { addressLine1: '3 Main Rd', city: 'Vredenburg', geoLat: -32.9, geoLng: 17.99 },
                scheduledStart: oldDay,
                scheduledEnd: oldDay,
                actualStart: oldDay,
                actualEnd: new Date(oldDay.getTime() + 90 * 60_000),
            },
        ]);

        const res = await request(app)
            .get(`/tracking/playback/${TECH}?date=${dayStr(oldDay)}`)
            .set('Authorization', asAdmin());

        expect(res.status).toBe(200);
        expect(res.body.data.routeDeleted).toBe(true);
        expect(res.body.data.routeRetentionDays).toBe(90);
        expect(res.body.data.pings).toEqual([]);
        expect(res.body.data.jobs).toHaveLength(1);
        expect(res.body.data.totals.onSiteMinutes).toBe(90);
    });

    it('does not flag a day inside the retention period', async () => {
        seedPing(0);
        const res = await request(app)
            .get(`/tracking/playback/${TECH}?date=${dayStr(new Date())}`)
            .set('Authorization', asAdmin());

        expect(res.status).toBe(200);
        expect(res.body.data.routeDeleted).toBe(false);
    });
});
