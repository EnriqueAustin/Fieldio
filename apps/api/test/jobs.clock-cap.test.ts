import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { jobRouter } from '../src/routes/jobs';
import { timeTrackingRouter } from '../src/routes/timeTracking';
import { notificationService } from '../src/services/notifications/notification.service';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/jobs', jobRouter);
app.use('/time-tracking', timeTrackingRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const THEMBA = 'tech_themba';
const LERATO = 'tech_lerato';
const VAN = 'van_1';
const HOUR = 3_600_000;
const NOW = new Date('2026-12-10T09:00:00Z');
const at = (iso: string) => new Date(iso);

const asTech = (userId = THEMBA) => authHeader({ role: 'TECHNICIAN', userId, companyId: COMPANY });
const asOffice = () => authHeader({ role: 'OFFICE', userId: 'office_1', companyId: COMPANY });
const tap = (jobId: string, status: string, clientAt = NOW, userId = THEMBA) =>
    request(app).patch(`/jobs/${jobId}/status`)
        .set({ Authorization: asTech(userId), 'X-Tapped-At': clientAt.toISOString() })
        .send({ status, clientAt: clientAt.toISOString() });
const job = (id: string, over: object = {}) => ({
    id, companyId: COMPANY, customerId: 'cust_1', customer: { id: 'cust_1', name: 'Acme' }, techId: THEMBA, vanId: null,
    status: 'ON_SITE', title: id, createdAt: at('2026-12-01T00:00:00Z'), actualStart: at('2026-12-09T14:00:00Z'),
    arrivedNotifiedAt: NOW, checklist: [], signatures: [{ id: 's' }], ...over,
});
const entry = (id: string, jobId: string, startTime: Date, over: object = {}) => ({
    id, companyId: COMPANY, jobId, userId: THEMBA, type: 'WRENCH', startTime, endTime: null, duration: null, needsReview: false,
    description: 'Auto-clocked on ON_SITE', ...over,
});
const byId = (id: string) => fakePrisma.timeEntry.rows.find((e: any) => e.id === id);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    fakePrisma.$reset();
    vi.clearAllMocks();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.user.seed([THEMBA, LERATO].map((id) => ({
        id, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: id, email: `${id}@example.test`, permissions: {},
    })));
});
afterEach(() => vi.useRealTimers());

describe('finishing or pausing a job stops only that job', () => {
    it.each(['COMPLETED', 'PAUSED'])('%s on a forgotten job leaves the clock of the current job running', async (status) => {
        fakePrisma.job.seed([job('job_a'), job('job_b')]);
        fakePrisma.timeEntry.seed([
            entry('te_a', 'job_a', at('2026-12-10T06:00:00Z'), { userId: LERATO }),
            entry('te_b', 'job_b', at('2026-12-10T08:00:00Z')),
        ]);
        expect((await tap('job_a', status)).status).toBe(200);
        expect(byId('te_a')).toMatchObject({ endTime: NOW, duration: 3 * 3600, needsReview: false });
        expect(byId('te_b').endTime).toBeNull();
    });

    it('stops the whole crew on the job, but not a mate who left for another one', async () => {
        fakePrisma.vanMember.seed([THEMBA, LERATO].map((userId) => ({ id: userId, vanId: VAN, userId })));
        fakePrisma.job.seed([job('job_a', { techId: null, vanId: VAN }), job('job_b')]);
        fakePrisma.timeEntry.seed([
            entry('te_themba', 'job_a', at('2026-12-10T06:00:00Z')),
            entry('te_lerato_a', 'job_a', at('2026-12-10T06:00:00Z'), { userId: LERATO, endTime: at('2026-12-10T07:00:00Z'), duration: 3600 }),
            entry('te_lerato_b', 'job_b', at('2026-12-10T07:00:00Z'), { userId: LERATO }),
        ]);
        await tap('job_a', 'COMPLETED');
        expect(byId('te_themba').endTime).toEqual(NOW);
        expect(byId('te_lerato_a').duration).toBe(3600);
        expect(byId('te_lerato_b').endTime).toBeNull();
    });

    it('arriving on a job still closes the clock of another job', async () => {
        fakePrisma.job.seed([job('job_a'), job('job_b', { status: 'EN_ROUTE' })]);
        fakePrisma.timeEntry.seed([entry('te_a', 'job_a', at('2026-12-10T06:00:00Z'))]);
        await tap('job_b', 'ON_SITE');
        expect(byId('te_a').endTime).toEqual(NOW);
        expect(fakePrisma.timeEntry.rows.find((e: any) => e.jobId === 'job_b').endTime ?? null).toBeNull();
    });
});

describe('a forgotten clock is capped when it is closed', () => {
    const EVENING = at('2026-12-09T14:00:00Z');
    const CAP = new Date(EVENING.getTime() + 12 * HOUR);

    it('counts 12 hours and marks the entry when the job is completed the next morning', async () => {
        fakePrisma.job.seed([job('job_a')]);
        fakePrisma.timeEntry.seed([entry('te_a', 'job_a', EVENING)]);
        await tap('job_a', 'COMPLETED');
        expect(byId('te_a')).toMatchObject({ endTime: CAP, duration: 12 * 3600, needsReview: true });
        expect(byId('te_a').description).toContain('Next tap on this job: completed');
        expect(fakePrisma.timeEntry.rows).toHaveLength(1);
    });

    it('lets the office type the end time although the travel before it ended seconds into the same minute', async () => {
        const arrived = at('2026-12-09T14:00:36Z');
        fakePrisma.timeEntry.seed([
            entry('te_t', 'job_a', at('2026-12-09T13:45:00Z'), { type: 'TRAVEL', endTime: arrived, duration: 936 }),
            entry('te_a', 'job_a', arrived, { endTime: new Date(arrived.getTime() + 12 * HOUR), duration: 12 * 3600, needsReview: true }),
        ]);
        const correct = (body: object) => request(app).patch('/time-tracking/te_a').set('Authorization', asOffice()).send({ reason: 'Left at 16:50', ...body });
        expect((await correct({ startTime: '2026-12-09T13:58:00.000Z', endTime: '2026-12-09T14:50:00.000Z' })).status).toBe(409);
        expect((await correct({ startTime: '2026-12-09T14:00:00.000Z', endTime: '2026-12-09T14:50:00.000Z' })).status).toBe(200);
        expect(byId('te_a')).toMatchObject({ duration: 50 * 60, needsReview: false });
    });

    it('uses the real tap time of a tap sent late', async () => {
        fakePrisma.job.seed([job('job_a')]);
        fakePrisma.timeEntry.seed([entry('te_a', 'job_a', EVENING)]);
        await tap('job_a', 'COMPLETED', at('2026-12-09T16:00:00Z'));
        expect(byId('te_a')).toMatchObject({ duration: 2 * 3600, needsReview: false });
    });

    it('records work the next morning on the same job as a new entry, for the crew too', async () => {
        fakePrisma.vanMember.seed([THEMBA, LERATO].map((userId) => ({ id: userId, vanId: VAN, userId })));
        fakePrisma.job.seed([job('job_a', { techId: null, vanId: VAN })]);
        fakePrisma.timeEntry.seed([entry('te_a', 'job_a', EVENING), entry('te_l', 'job_a', EVENING, { userId: LERATO })]);
        await tap('job_a', 'ON_SITE', at('2026-12-10T06:00:00Z'));
        await tap('job_a', 'COMPLETED');
        for (const [cut, userId] of [['te_a', THEMBA], ['te_l', LERATO]]) {
            expect(byId(cut)).toMatchObject({ duration: 12 * 3600, needsReview: true });
            const morning = fakePrisma.timeEntry.rows.filter((e: any) => e.userId === userId && e.id !== cut);
            expect(morning).toEqual([expect.objectContaining({ startTime: at('2026-12-10T06:00:00Z'), duration: 3 * 3600, needsReview: false })]);
        }
    });

    it('leaves a clock that is still within the limit alone when the same status is sent again', async () => {
        fakePrisma.job.seed([job('job_a')]);
        fakePrisma.timeEntry.seed([entry('te_a', 'job_a', at('2026-12-10T06:00:00Z'))]);
        await tap('job_a', 'ON_SITE');
        expect(fakePrisma.timeEntry.rows).toHaveLength(1);
        expect(byId('te_a').endTime).toBeNull();
    });

    it('tells the office which entries to check, until the office edits them', async () => {
        fakePrisma.timeEntry.seed([entry('te_a', 'job_a', EVENING), entry('te_b', 'job_b', at('2026-12-08T06:00:00Z'), { endTime: at('2026-12-08T08:00:00Z'), duration: 7200 })]);
        const list = async () => (await request(app).get('/time-tracking?from=2026-12-07&to=2026-12-13').set('Authorization', asOffice())).body.data.entries;
        const flags = (entries: any[]) => Object.fromEntries(entries.map((e) => [e.id, e.needsReview]));
        expect(flags(await list())).toEqual({ te_a: true, te_b: false });

        const edit = await request(app).patch('/time-tracking/te_a').set('Authorization', asOffice())
            .send({ endTime: '2026-12-09T16:00:00.000Z', reason: 'Left at 18:00' });
        expect(edit.status).toBe(200);
        expect(flags(await list())).toEqual({ te_a: false, te_b: false });
        expect(byId('te_a').duration).toBe(7200);
    });
});

describe('status taps that reach a cancelled job', () => {
    const CANCELED_AT = at('2026-12-10T08:00:00Z');
    const seed = (over: object = {}) => {
        fakePrisma.job.seed([job('job_a', { status: 'CANCELED', actualStart: null, ...over })]);
        fakePrisma.auditLog.seed([{ id: 'c1', companyId: COMPANY, entityType: 'JOB', entityId: 'job_a', action: 'JOB_CANCELED', createdAt: CANCELED_AT }]);
    };
    const hours = (userId = THEMBA) => fakePrisma.timeEntry.rows
        .filter((e: any) => e.userId === userId && e.jobId === 'job_a')
        .map((e: any) => [e.type, e.startTime.toISOString().slice(11, 16), e.endTime.toISOString().slice(11, 16), e.needsReview]);

    it('books the hours up to the next tap, or to the cancellation, and alerts the office once', async () => {
        seed();
        expect((await tap('job_a', 'EN_ROUTE', at('2026-12-10T06:00:00Z'))).status).toBe(200);
        expect(hours()).toEqual([['TRAVEL', '06:00', '08:00', true]]);
        expect((await tap('job_a', 'ON_SITE', at('2026-12-10T06:30:00Z'))).status).toBe(200);
        expect(hours()).toEqual([['TRAVEL', '06:00', '06:30', false], ['WRENCH', '06:30', '08:00', true]]);
        expect((await tap('job_a', 'COMPLETED', at('2026-12-10T07:30:00Z'))).status).toBe(200);
        expect(hours()).toEqual([['TRAVEL', '06:00', '06:30', false], ['WRENCH', '06:30', '07:30', false]]);

        expect(fakePrisma.job.rows[0].status).toBe('CANCELED');
        expect(notificationService.notifyStaff).toHaveBeenCalledTimes(1);
        expect(notificationService.notifyStaff).toHaveBeenCalledWith(COMPANY, 'Check a cancelled job', expect.stringContaining('job_a'), expect.stringMatching(/^\/jobs\//));
        expect(notificationService.notifyCustomer).not.toHaveBeenCalled();
    });

    it('changes nothing when the same taps are sent again', async () => {
        seed();
        const taps = [['EN_ROUTE', '2026-12-10T06:00:00Z'], ['ON_SITE', '2026-12-10T06:30:00Z'], ['PAUSED', '2026-12-10T07:30:00Z']];
        for (const [s, t] of taps) await tap('job_a', s, at(t));
        const once = JSON.stringify(hours());
        for (const [s, t] of taps) expect((await tap('job_a', s, at(t))).status).toBe(200);
        expect(JSON.stringify(hours())).toBe(once);
    });

    it('trims the clock the cancellation stopped back to the real finish', async () => {
        seed();
        fakePrisma.timeEntry.seed([entry('te_a', 'job_a', at('2026-12-10T06:00:00Z'), { endTime: CANCELED_AT, duration: 7200 })]);
        await tap('job_a', 'COMPLETED', at('2026-12-10T07:00:00Z'));
        expect(byId('te_a').duration).toBe(3600);
    });

    it('clocks the crew, but never over work on another job or hours the office corrected', async () => {
        fakePrisma.vanMember.seed([THEMBA, LERATO].map((userId) => ({ id: userId, vanId: VAN, userId })));
        seed({ techId: null, vanId: VAN });
        fakePrisma.timeEntry.seed([
            entry('te_l', 'job_b', at('2026-12-10T05:00:00Z'), { userId: LERATO, endTime: at('2026-12-10T07:30:00Z'), duration: 9000 }),
            entry('te_later', 'job_b', at('2026-12-10T07:15:00Z')),
        ]);
        await tap('job_a', 'ON_SITE', at('2026-12-10T06:00:00Z'));
        expect(hours()).toEqual([['WRENCH', '06:00', '07:15', true]]);
        expect(hours(LERATO)).toEqual([]);
        expect(byId('te_later').endTime).toBeNull();

        Object.assign(fakePrisma.timeEntry.rows.find((e: any) => e.jobId === 'job_a'), { needsReview: false });
        await tap('job_a', 'COMPLETED', at('2026-12-10T06:30:00Z'));
        expect(hours()).toEqual([['WRENCH', '06:00', '07:15', false]]);
    });

    it('refuses a tap made after the cancellation and tells the technician', async () => {
        seed();
        for (const res of [await tap('job_a', 'ON_SITE', at('2026-12-10T08:30:00Z')), await request(app).patch('/jobs/job_a/status').set('Authorization', asTech()).send({ status: 'ON_SITE' })]) {
            expect(res.status).toBe(409);
            expect(res.body.code).toBe('JOB_CANCELED');
            expect(res.body.message).toMatch(/cancelled this job on .*"On site" was not saved/);
        }
        expect(fakePrisma.timeEntry.rows).toEqual([]);
        expect(notificationService.notifyStaff).not.toHaveBeenCalled();
    });

    it('is only open to someone who was on the job', async () => {
        seed();
        expect((await tap('job_a', 'ON_SITE', at('2026-12-10T06:00:00Z'), LERATO)).status).toBe(403);
        const stranger = request(app).patch('/jobs/job_a/status')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: THEMBA, companyId: 'company_2' }))
            .send({ status: 'ON_SITE', clientAt: '2026-12-10T06:00:00.000Z' });
        expect((await stranger).status).toBe(404);
    });
});
