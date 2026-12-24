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
const notifyStaff = vi.fn(async () => {});
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: {
        notifyCustomer: vi.fn(async () => {}),
        notifyUser: vi.fn(async () => {}),
        notifyStaff: (...args: unknown[]) => (notifyStaff as any)(...args),
    },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';

function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.use('/jobs', jobRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const COMPANY = 'company_1';
const TECH_ID = 'tech_1';
const tech = authHeader({ role: 'TECHNICIAN', userId: TECH_ID });
const office = authHeader({ role: 'OFFICE', userId: 'office_1' });
const KEY = '22222222-2222-4222-8222-222222222222';

const pauseNotes = () =>
    fakePrisma.auditLog.rows.filter((r: any) => r.action === 'JOB_NOTE_ADDED' && r.metadata?.kind === 'pause_reason');

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.user.seed([{ id: TECH_ID, companyId: COMPANY, role: 'TECHNICIAN', email: 'sipho@test', firstName: 'Sipho' }]);
    fakePrisma.job.seed([
        {
            id: 'job_1', companyId: COMPANY, customerId: 'cust_1', techId: TECH_ID, vanId: null, title: 'Geyser',
            status: 'ON_SITE', actualStart: new Date(Date.now() - 3600_000), checklist: [], signatures: [],
        },
    ]);
});

const pause = (body: Record<string, unknown>, key?: string) => {
    const req = request(app).patch('/jobs/job_1/status').set('Authorization', tech);
    if (key) req.set('Idempotency-Key', key);
    return req.send({ status: 'PAUSED', ...body });
};

describe('pause reason', () => {
    it('stores the reason as a job note and on the timeline, and the office sees it', async () => {
        const res = await pause({ pause: { reason: 'WAITING_PARTS', note: '22mm elbow' } });
        expect(res.status).toBe(200);
        expect(fakePrisma.job.rows[0].status).toBe('PAUSED');

        const notes = pauseNotes();
        expect(notes).toHaveLength(1);
        expect(notes[0].metadata).toMatchObject({ reason: 'WAITING_PARTS', note: '22mm elbow' });
        expect(fakePrisma.jobTimelineEvent.rows[0].message).toContain('Waiting for parts: 22mm elbow');

        // The fake has no joins, so relations are embedded on the rows.
        notes[0].user = { id: TECH_ID, email: 'sipho@test', firstName: 'Sipho', lastName: null };
        Object.assign(fakePrisma.job.rows[0], { lineItems: [], photos: [], expenses: [], purchaseOrders: [] });
        const detail = await request(app).get('/jobs/job_1').set('Authorization', office);
        expect(detail.status).toBe(200);
        const note = detail.body.data.job.notes.find((n: any) => n.kind === 'pause_reason');
        expect(note.message).toBe('Paused — Waiting for parts: 22mm elbow');
    });

    it('is idempotent on an offline replay with the same key, and on a re-sent PAUSED', async () => {
        const body = { clientAt: new Date().toISOString(), pause: { reason: 'CUSTOMER_NOT_AVAILABLE' } };
        expect((await pause(body, KEY)).status).toBe(200);
        const replay = await pause(body, KEY);
        expect(replay.status).toBe(200);
        expect(replay.headers['idempotent-replay']).toBeDefined();
        // A retry that lost its key: the job is already PAUSED, so no second note.
        expect((await pause(body)).status).toBe(200);
        expect(pauseNotes()).toHaveLength(1);
    });

    it('still pauses without a reason, and rejects an unknown reason', async () => {
        const bad = await pause({ pause: { reason: 'LUNCH' } });
        expect(bad.status).toBe(400);
        expect(fakePrisma.job.rows[0].status).toBe('ON_SITE');

        const ok = await pause({});
        expect(ok.status).toBe(200);
        expect(pauseNotes()).toHaveLength(0);
    });

    it('lets a tech ask the office for a quote when field quoting is off', async () => {
        notifyStaff.mockClear();
        // The fake has no joins; addNote includes the author, so attach one.
        const realCreate = fakePrisma.auditLog.create.bind(fakePrisma.auditLog);
        const spy = vi.spyOn(fakePrisma.auditLog, 'create').mockImplementation(async (args: any) => ({
            ...(await realCreate(args)),
            user: { id: TECH_ID, email: 'sipho@test', firstName: 'Sipho', lastName: null },
        }));
        const res = await request(app)
            .post('/jobs/job_1/notes')
            .set('Authorization', tech)
            .send({ message: 'Customer wants a quote for a new geyser', kind: 'quote_request' });
        expect(res.status).toBe(201);
        expect(res.body.data.note.kind).toBe('quote_request');
        expect(fakePrisma.auditLog.rows[0].metadata).toMatchObject({ kind: 'quote_request' });
        expect(notifyStaff).toHaveBeenCalledWith(COMPANY, 'Quote requested from site', expect.stringContaining('Geyser'), expect.stringMatching(/^\/jobs\//));

        const spoofed = await request(app)
            .post('/jobs/job_1/notes')
            .set('Authorization', tech)
            .send({ message: 'x', kind: 'pause_reason' });
        expect(spoofed.status).toBe(400);
        spy.mockRestore();
    });

    it('ignores a pause reason sent with another status', async () => {
        const res = await request(app)
            .patch('/jobs/job_1/status')
            .set('Authorization', tech)
            .send({ status: 'ON_SITE', pause: { reason: 'WEATHER' } });
        expect(res.status).toBe(200);
        expect(pauseNotes()).toHaveLength(0);
    });
});
