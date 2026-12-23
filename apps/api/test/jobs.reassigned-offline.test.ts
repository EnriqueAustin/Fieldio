import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(), notifyStaff: vi.fn(), notify: vi.fn() },
}));
vi.mock('../src/modules/jobs/summary-pdf.service', () => ({
    jobSummaryService: { generateAndSend: vi.fn(async () => ({})) },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { digitalFormsRouter } from '../src/routes/digitalForms';
import { jobRouter } from '../src/routes/jobs';
import { recordCrewRemoved } from '../src/modules/jobs/field-access';
import { notificationService } from '../src/services/notifications/notification.service';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/jobs', jobRouter);
app.use('/digital-forms', digitalFormsRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const JOB = '11111111-1111-1111-1111-111111111111';
const FORM = '22222222-2222-2222-2222-222222222222';
const BEFORE = 'tech_before';
const AFTER = 'tech_after';
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const as = (userId: string) => ({ Authorization: authHeader({ role: 'TECHNICIAN', userId, companyId: COMPANY }) });
const note = (userId: string, tappedAt?: string) =>
    request(app)
        .post(`/jobs/${JOB}/notes`)
        .set({ ...as(userId), ...(tappedAt ? { 'X-Tapped-At': tappedAt } : {}) })
        .send({ message: 'Replaced the valve' });
const status = (body: Record<string, unknown> & { clientAt: string }) =>
    request(app).patch(`/jobs/${JOB}/status`).set({ ...as(BEFORE), 'X-Tapped-At': body.clientAt }).send(body);
const job = () => fakePrisma.job.rows[0];

beforeEach(async () => {
    fakePrisma.$reset();
    vi.clearAllMocks();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.user.seed([
        { id: BEFORE, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Bongani', permissions: {} },
        { id: AFTER, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Lerato', permissions: {} },
    ]);
    fakePrisma.digitalFormTemplate.seed([{ id: FORM, companyId: COMPANY, name: 'Safety check', active: true, schema: {} }]);
    fakePrisma.job.seed([
        {
            id: JOB, companyId: COMPANY, customerId: 'cust_1', techId: AFTER, vanId: null, status: 'ASSIGNED', title: 'Burst geyser',
            createdAt: new Date(Date.now() - 5 * 86_400_000), actualStart: null, checklist: [], signatures: [{ id: 'sig_1' }],
            customer: { id: 'cust_1', name: 'Acme' },
        },
    ]);
    await recordCrewRemoved(COMPANY, JOB, { techId: BEFORE, vanId: null }, { techId: AFTER, vanId: null }, 'office_1');
    fakePrisma.auditLog.rows[0].createdAt = new Date(Date.now() - 60 * 60_000);
});

describe('work done without signal before the job was given to someone else', () => {
    it('is accepted when it arrives, and the office is told once', async () => {
        expect((await note(BEFORE, minutesAgo(90))).status).toBe(201);
        expect((await note(BEFORE, minutesAgo(80))).status).toBe(201);
        expect(notificationService.notifyStaff).toHaveBeenCalledTimes(1);
    });

    it('covers forms too', async () => {
        const res = await request(app)
            .post('/digital-forms/submissions')
            .set({ ...as(BEFORE), 'X-Tapped-At': minutesAgo(90) })
            .send({ templateId: FORM, jobId: JOB, data: { ok: 'yes' } });
        expect(res.status).toBe(201);
    });

    it('is refused when done after the job was taken away, without a tap time, or by anyone else', async () => {
        expect((await note(BEFORE, minutesAgo(30))).status).toBe(403);
        expect((await note(BEFORE)).status).toBe(403);
        expect((await note('tech_never_on_it', minutesAgo(90))).status).toBe(403);
        expect((await note(BEFORE, minutesAgo(8 * 24 * 60))).status).toBe(403);
        expect(notificationService.notifyStaff).not.toHaveBeenCalled();
    });

    it('finishes the job with the real hours and tells the new technician', async () => {
        const arrived = minutesAgo(180);
        const finished = minutesAgo(90);
        expect((await status({ status: 'ON_SITE', clientAt: arrived })).status).toBe(200);
        expect(job().status).toBe('ASSIGNED');

        expect((await status({ status: 'COMPLETED', clientAt: finished })).status).toBe(200);
        expect(job().status).toBe('COMPLETED');
        expect(new Date(job().actualStart).toISOString()).toBe(arrived);
        expect(new Date(job().actualEnd).toISOString()).toBe(finished);
        const [entry, ...others] = fakePrisma.timeEntry.rows;
        expect(others).toEqual([]);
        expect(entry.userId).toBe(BEFORE);
        expect(new Date(entry.startTime).toISOString()).toBe(arrived);
        expect(new Date(entry.endTime).toISOString()).toBe(finished);
        expect(notificationService.notifyUser).toHaveBeenCalledWith(
            AFTER, COMPANY, 'ALERT', 'Job already done', expect.any(String), expect.anything(),
        );
    });

    it('leaves the job alone once the new technician has started', async () => {
        job().status = 'ON_SITE';
        fakePrisma.timeEntry.seed([
            { id: 'te_new', companyId: COMPANY, jobId: JOB, userId: AFTER, type: 'WRENCH', startTime: new Date(Date.now() - 20 * 60_000), endTime: null },
        ]);
        expect((await status({ status: 'ON_SITE', clientAt: minutesAgo(180) })).status).toBe(200);
        expect((await status({ status: 'COMPLETED', clientAt: minutesAgo(90) })).status).toBe(200);

        expect(job().status).toBe('ON_SITE');
        expect(fakePrisma.timeEntry.rows.find((e: any) => e.id === 'te_new').endTime).toBeNull();
        expect(fakePrisma.timeEntry.rows.find((e: any) => e.userId === BEFORE).endTime).toBeTruthy();
    });
});
