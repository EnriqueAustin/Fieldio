import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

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
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { schedulingRouter } from '../src/routes/scheduling';

function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.use('/schedule', schedulingRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const COMPANY = 'company_1';
const TECH = 'tech_1';
const START = '2026-11-20T08:00:00.000Z';
const END = '2026-11-20T10:00:00.000Z';

const asDispatcher = () => authHeader({ role: 'DISPATCHER', userId: 'disp_1', companyId: COMPANY });
const asTech = () => authHeader({ role: 'TECHNICIAN', userId: TECH, companyId: COMPANY });

const seedClash = () => {
    fakePrisma.user.seed([
        { id: TECH, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Sipho', lastName: 'Ndlovu', skills: [] },
    ]);
    fakePrisma.job.seed([
        {
            id: 'job_new', companyId: COMPANY, techId: null, vanId: null, status: 'REQUESTED', title: 'Emergency geyser',
            scheduledStart: new Date(START), scheduledEnd: new Date(END),
        },
        {
            id: 'job_busy', companyId: COMPANY, techId: TECH, vanId: null, status: 'ASSIGNED', title: 'Tap repair',
            scheduledStart: new Date('2026-11-20T09:00:00.000Z'), scheduledEnd: new Date('2026-11-20T11:00:00.000Z'),
        },
    ]);
};

const patch = (body: Record<string, unknown>, auth = asDispatcher()) =>
    request(app).patch('/schedule/jobs/job_new').set('Authorization', auth).send(body);

beforeEach(() => {
    fakePrisma.$reset();
});

describe('POST /schedule/jobs double-booking override', () => {
    const create = (body: Record<string, unknown>) =>
        request(app)
            .post('/schedule/jobs')
            .set('Authorization', asDispatcher())
            .send({
                customerId: 'cust_1', propertyId: 'prop_1', title: 'Emergency geyser',
                scheduledStart: '2026-11-20T09:30:00.000Z', scheduledEnd: '2026-11-20T10:30:00.000Z',
                techId: TECH, ...body,
            });

    const seedCreate = () => {
        seedClash();
        fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Mthembu', deletedAt: null }]);
        fakePrisma.property.seed([{ id: 'prop_1', companyId: COMPANY, customerId: 'cust_1', addressLine1: '1 Main Rd', city: 'JHB' }]);
    };

    it('409s a clash with the clashing job attached', async () => {
        seedCreate();
        const res = await create({});

        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ canOverride: true, conflicts: [expect.objectContaining({ jobId: 'job_busy' })] });
    });

    it('books over the clash and audits it against the new job', async () => {
        seedCreate();
        const res = await create({ allowOverlap: true });

        expect(res.status).toBe(201);
        expect(fakePrisma.auditLog.rows).toEqual([
            expect.objectContaining({
                userId: 'disp_1',
                action: 'SCHEDULE_OVERRIDE',
                entityId: res.body.data.job.id,
                metadata: { conflictingJobIds: ['job_busy'] },
            }),
        ]);
    });
});

describe('PATCH /schedule/jobs/:id double-booking override', () => {
    it('409s a clash and names the clashing job so the UI can offer "Book anyway"', async () => {
        seedClash();
        const res = await patch({ techId: TECH });

        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ code: 'SCHEDULE_CONFLICT', canOverride: true });
        expect(res.body.message).toMatch(/already booked/i);
        expect(res.body.conflicts).toEqual([
            expect.objectContaining({
                jobId: 'job_busy',
                title: 'Tap repair',
                holder: 'Sipho Ndlovu',
                kind: 'tech',
                start: '2026-11-20T09:00:00.000Z',
                end: '2026-11-20T11:00:00.000Z',
            }),
        ]);
        expect(fakePrisma.job.rows.find((j: any) => j.id === 'job_new').techId).toBeNull();
    });

    it('books over the clash when an office role sends allowOverlap, and audits it', async () => {
        seedClash();
        const res = await patch({ techId: TECH, allowOverlap: true });

        expect(res.status).toBe(200);
        const job = fakePrisma.job.rows.find((j: any) => j.id === 'job_new');
        expect(job.techId).toBe(TECH);
        expect(job.status).toBe('ASSIGNED');
        expect(fakePrisma.auditLog.rows).toEqual([
            expect.objectContaining({
                companyId: COMPANY,
                userId: 'disp_1',
                action: 'SCHEDULE_OVERRIDE',
                entityId: 'job_new',
                metadata: { conflictingJobIds: ['job_busy'] },
            }),
        ]);
    });

    it('does not audit an override that had nothing to override', async () => {
        seedClash();
        fakePrisma.job.rows.find((j: any) => j.id === 'job_busy').techId = null;
        const res = await patch({ techId: TECH, allowOverlap: true });

        expect(res.status).toBe(200);
        expect(fakePrisma.auditLog.rows).toHaveLength(0);
    });

    it('never overrides leave', async () => {
        seedClash();
        fakePrisma.job.rows.find((j: any) => j.id === 'job_busy').techId = null;
        fakePrisma.timeOff.seed([
            {
                id: 'off_1', companyId: COMPANY, userId: TECH, reason: 'Sick',
                start: new Date('2026-11-20T00:00:00.000Z'), end: new Date('2026-11-21T00:00:00.000Z'),
            },
        ]);
        const res = await patch({ techId: TECH, allowOverlap: true });

        expect(res.status).toBe(409);
        expect(res.body.canOverride).toBe(false);
        expect(res.body.message).toMatch(/on leave/i);
    });

    it('refuses the override flag from a technician', async () => {
        seedClash();
        const res = await patch({ techId: TECH, allowOverlap: true }, asTech());

        expect(res.status).toBe(403);
        expect(fakePrisma.job.rows.find((j: any) => j.id === 'job_new').techId).toBeNull();
    });

    it('400s a non-boolean allowOverlap', async () => {
        seedClash();
        const res = await patch({ techId: TECH, allowOverlap: 'yes' });

        expect(res.status).toBe(400);
    });
});
