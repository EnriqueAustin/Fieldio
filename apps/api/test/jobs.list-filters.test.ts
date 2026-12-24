import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/socket.service', () => ({
    socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() },
}));
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(), notify: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { buildJobListWhere } from '../src/modules/jobs/jobs.service';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';

const clauses = (where: any) => where.AND as any[];

describe('buildJobListWhere (office jobs list filters)', () => {
    it('always scopes to the company and live jobs', () => {
        const where = buildJobListWhere('co-1', { q: 'geyser', techId: 'u-1', status: 'TO_INVOICE' });
        expect(clauses(where)[0]).toEqual({ companyId: 'co-1', deletedAt: null });
    });

    it('matches jobs of customers whose phone matches the search', () => {
        const where = buildJobListWhere('co-1', { q: '071 555 0404', phoneCustomerIds: ['cust-9'] });
        const search = clauses(where).find((c) => Array.isArray(c.OR) && c.OR.some((o: any) => o.title));
        expect(search.OR).toContainEqual({ customerId: { in: ['cust-9'] } });
    });

    it('UNSCHEDULED means open jobs with no start time', () => {
        const where = buildJobListWhere('co-1', { status: 'UNSCHEDULED' });
        expect(clauses(where)).toContainEqual({
            scheduledStart: null,
            status: { notIn: ['COMPLETED', 'CANCELED'] },
        });
    });

    it('TO_INVOICE means completed with no live invoice (none, or voided)', () => {
        const where = buildJobListWhere('co-1', { status: 'TO_INVOICE' });
        expect(clauses(where)).toContainEqual({ status: 'COMPLETED' });
        expect(clauses(where)).toContainEqual({
            OR: [{ invoice: { is: null } }, { invoice: { is: { status: 'VOID' } } }],
        });
    });

    it('IN_PROGRESS covers en route, on site and paused', () => {
        const where = buildJobListWhere('co-1', { status: 'IN_PROGRESS' });
        expect(clauses(where)).toContainEqual({ status: { in: ['EN_ROUTE', 'ON_SITE', 'PAUSED'] } });
    });

    it('OPEN before today leaves out finished, undated and later jobs, and one at midnight today', async () => {
        const midnight = new Date('2026-12-22T22:00:00Z');
        const where = buildJobListWhere('co-1', { status: 'OPEN', to: midnight });
        const seed = (id: string, status: string, scheduledStart: Date | null) => ({ id, companyId: 'co-1', status, scheduledStart });
        const yesterday = new Date('2026-12-22T08:00:00Z');
        fakePrisma.$reset();
        fakePrisma.job.seed([
            seed('late', 'ASSIGNED', yesterday),
            seed('late_on_site', 'ON_SITE', yesterday),
            seed('done', 'COMPLETED', yesterday),
            seed('off', 'CANCELED', yesterday),
            seed('midnight', 'ASSIGNED', midnight),
            seed('undated', 'REQUESTED', null),
        ]);
        const found = await fakePrisma.job.findMany({ where });
        expect(found.map((j: any) => j.id)).toEqual(['late', 'late_on_site']);
        expect(clauses(where)).toContainEqual({ scheduledStart: { lt: midnight } });
    });

    it('ignores unknown status values instead of passing them to Prisma', () => {
        const where = buildJobListWhere('co-1', { status: 'DROP TABLE' });
        expect(clauses(where)).toHaveLength(1);
    });

    it('unassigned means no tech and no van; a tech id includes their van jobs', () => {
        expect(clauses(buildJobListWhere('co-1', { techId: 'unassigned' }))).toContainEqual({
            techId: null,
            vanId: null,
        });
        expect(clauses(buildJobListWhere('co-1', { techId: 'u-9' }))).toContainEqual({
            OR: [{ techId: 'u-9' }, { van: { members: { some: { userId: 'u-9' } } } }],
        });
    });

    it('search hits title, customer and address, and the job # only for id-like text', () => {
        const text = clauses(buildJobListWhere('co-1', { q: '  Pretorius ' })).at(-1);
        expect(text.OR).toHaveLength(4);
        expect(text.OR[1]).toEqual({ customer: { name: { contains: 'Pretorius', mode: 'insensitive' } } });

        const byId = clauses(buildJobListWhere('co-1', { q: 'AB12CD34' })).at(-1);
        expect(byId.OR).toContainEqual({ id: { startsWith: 'ab12cd34' } });
    });

    it('applies a half-open scheduled window', () => {
        const from = new Date('2026-11-26T00:00:00Z');
        const to = new Date('2026-11-27T00:00:00Z');
        expect(clauses(buildJobListWhere('co-1', { from, to }))).toContainEqual({
            scheduledStart: { gte: from, lt: to },
        });
    });
});

describe('GET /jobs/counts', () => {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.use('/jobs', jobRouter);
    app.use(errorHandler);

    it('is an office view: technicians are refused', async () => {
        const res = await request(app)
            .get('/jobs/counts')
            .set('Authorization', authHeader({ role: 'TECHNICIAN' }));
        expect(res.status).toBe(403);
    });
});
