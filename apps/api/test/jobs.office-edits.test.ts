import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/socket.service', () => ({ socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() } }));
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(), notifyStaff: vi.fn(), notify: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';
import { schedulingRouter } from '../src/routes/scheduling';
import { notificationService } from '../src/services/notifications/notification.service';
import { socketService } from '../src/services/socket.service';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/jobs', jobRouter);
app.use('/schedule', schedulingRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const id = (n: number) => `${n}`.repeat(8) + `-${`${n}`.repeat(4)}-4${`${n}`.repeat(3)}-8${`${n}`.repeat(3)}-` + `${n}`.repeat(12);
const [JOB, BUSY, CUSTOMER, PROPERTY, THEMBA, LERATO, LINE] = [1, 2, 3, 4, 5, 6, 7].map(id);
const DAY = 86_400_000;
// 08:00 UTC, two days from now.
const START = new Date(Math.floor(Date.now() / DAY) * DAY + 2 * DAY + 8 * 3_600_000);
const plus = (hours: number) => new Date(START.getTime() + hours * 3_600_000);
const LOADED_AT = new Date('2026-12-01T08:00:00Z');

const as = (role: string, userId = 'office_1') => authHeader({ role, userId, companyId: COMPANY });
const job = () => fakePrisma.job.rows.find((j: any) => j.id === JOB);
const seedJob = (over: object = {}) => fakePrisma.job.seed([{
    id: JOB, companyId: COMPANY, customerId: CUSTOMER, customer: { id: CUSTOMER, name: 'Acme' }, propertyId: PROPERTY, techId: THEMBA, vanId: null,
    status: 'ASSIGNED', title: 'Leaking geyser', description: 'Gate 12', priority: 'MEDIUM', templateId: null, projectId: null,
    scheduledStart: START, scheduledEnd: plus(1), updatedAt: LOADED_AT, checklist: [], lineItems: [], signatures: [], photos: [], timeEntries: [], expenses: [], purchaseOrders: [], inventoryUsages: [], ...over,
}]);
const seedBusy = (techId = THEMBA) => fakePrisma.job.seed([{
    id: BUSY, companyId: COMPANY, customerId: CUSTOMER, techId, vanId: null, status: 'ASSIGNED', title: 'Tap repair', scheduledStart: START, scheduledEnd: plus(1),
}]);

beforeEach(() => {
    fakePrisma.$reset();
    vi.clearAllMocks();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {}, jobSequence: 0 }]);
    fakePrisma.customer.seed([{ id: CUSTOMER, companyId: COMPANY, name: 'Acme' }]);
    fakePrisma.property.seed([{ id: PROPERTY, companyId: COMPANY, customerId: CUSTOMER, addressLine1: '1 Main Rd', city: 'JHB' }]);
    fakePrisma.user.seed([[THEMBA, 'Themba'], [LERATO, 'Lerato']].map(([uid, firstName]) => ({
        id: uid, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName, lastName: 'Nkosi', email: `${firstName}@example.test`, skills: [], permissions: {},
    })));
});

describe('two people editing the same job', () => {
    const edit = (body: object) => request(app).patch(`/jobs/${JOB}`).set('Authorization', as('OFFICE')).send(body);
    const basis = (loaded: object) => ({ loaded, expectedUpdatedAt: LOADED_AT.toISOString() });

    it('refuses to undo a field someone else changed, and names it', async () => {
        seedJob();
        expect((await edit({ title: 'Burst geyser', ...basis({ title: 'Leaking geyser' }) })).status).toBe(200);
        const second = await edit({ title: 'Geyser service', ...basis({ title: 'Leaking geyser' }) });
        expect(second.status).toBe(409);
        expect(second.body).toMatchObject({ code: 'JOB_CHANGED', message: expect.stringMatching(/^Someone else changed this job while you had it open \(title\)/) });
        expect(job().title).toBe('Burst geyser');
    });

    it('keeps both edits when they touch different fields', async () => {
        seedJob();
        await edit({ description: 'Gate 44', ...basis({ description: 'Gate 12' }) });
        expect((await edit({ title: 'Burst geyser', ...basis({ title: 'Leaking geyser' }) })).status).toBe(200);
        expect(job()).toMatchObject({ title: 'Burst geyser', description: 'Gate 44' });
    });

    it('is no conflict when only a status tap or a reminder touched the job, or both typed the same', async () => {
        seedJob({ updatedAt: new Date('2026-12-02T08:00:00Z'), status: 'ON_SITE' });
        expect((await edit({ title: 'Burst geyser', ...basis({ title: 'Leaking geyser' }) })).status).toBe(200);
        expect((await edit({ title: 'Burst geyser', ...basis({ title: 'Leaking geyser' }) })).status).toBe(200);
    });

    it('checks again when another save lands between the read and the write', async () => {
        seedJob();
        const results = await Promise.all([
            edit({ title: 'One', ...basis({ title: 'Leaking geyser' }) }),
            edit({ title: 'Two', ...basis({ title: 'Leaking geyser' }) }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(job().title).toBe(results.find((r) => r.status === 200)!.body.data.job.title);
    });

    it('works as before for a client that does not say what it loaded, and is strict without the old values', async () => {
        seedJob();
        expect((await edit({ title: 'One' })).status).toBe(200);
        job().updatedAt = new Date('2026-12-03T08:00:00Z');
        expect((await edit({ title: 'Two', expectedUpdatedAt: LOADED_AT.toISOString() })).status).toBe(409);
    });

    it('protects the time and technician on the schedule in the same way', async () => {
        seedJob();
        const move = (body: object) => request(app).patch(`/schedule/jobs/${JOB}`).set('Authorization', as('DISPATCHER')).send(body);
        const loaded = { techId: THEMBA, vanId: null, scheduledStart: START.toISOString(), scheduledEnd: plus(1).toISOString() };
        const slot = (h: number, techId = THEMBA) => ({ techId, vanId: null, scheduledStart: plus(h).toISOString(), scheduledEnd: plus(h + 1).toISOString(), loaded });
        expect((await move(slot(3))).status).toBe(200);
        const second = await move(slot(5, LERATO));
        expect(second.status).toBe(409);
        expect(second.body.message).toContain('(start time, end time)');
        expect(job()).toMatchObject({ techId: THEMBA, scheduledStart: plus(3) });
    });

    it('accepts the default end the schedule shows for a visit without one', async () => {
        seedJob({ scheduledEnd: null });
        const res = await request(app).patch(`/schedule/jobs/${JOB}`).set('Authorization', as('DISPATCHER')).send({
            scheduledStart: plus(3).toISOString(), scheduledEnd: plus(4).toISOString(),
            loaded: { scheduledStart: START.toISOString(), scheduledEnd: plus(1).toISOString() },
        });
        expect(res.status).toBe(200);
    });
});

describe('reopening a cancelled visit', () => {
    const reopen = (body: object = {}) => request(app).post(`/jobs/${JOB}/reopen`).set('Authorization', as('OFFICE')).send({ reason: 'Customer called back', ...body });

    it('gives the visit its slot back and tells the technician and the customer', async () => {
        seedJob({ status: 'CANCELED' });
        const res = await reopen();
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ unscheduledReason: null, job: { status: 'ASSIGNED', techId: THEMBA } });
        expect(notificationService.notifyUser).toHaveBeenCalledWith(THEMBA, COMPANY, 'JOB_ASSIGNED', 'Job is back on', expect.any(String), expect.anything());
        expect(notificationService.notifyCustomer).toHaveBeenCalledTimes(1);
        expect(vi.mocked(notificationService.notifyCustomer).mock.calls[0][3]).toMatchObject({ event: 'JOB_BOOKED' });
    });

    it('does not message the customer when the office says so', async () => {
        seedJob({ status: 'CANCELED' });
        await reopen({ notifyCustomer: false });
        expect(notificationService.notifyUser).toHaveBeenCalled();
        expect(notificationService.notifyCustomer).not.toHaveBeenCalled();
    });

    it.each([
        ['the slot was given away', {}, () => seedBusy(), /already booked: "Tap repair"/],
        ['the time has passed', { scheduledStart: new Date(Date.now() - DAY), scheduledEnd: new Date(Date.now() - DAY + 3_600_000) }, () => undefined, /has passed/],
        ['the technician left', {}, () => (fakePrisma.user.rows[0].status = 'DISABLED'), /no longer available/],
        ['the technician is on leave', {}, () => fakePrisma.timeOff.seed([{ id: 'lv', companyId: COMPANY, userId: THEMBA, start: plus(-5), end: plus(5), reason: 'Leave' }]), /leave|off/i],
    ])('comes back without a time when %s, and says why', async (_name, over, prepare, reason) => {
        seedJob({ status: 'CANCELED', reminder24hSentAt: new Date(), ...over });
        prepare();
        const res = await reopen();
        expect(res.status).toBe(200);
        expect(res.body.data.unscheduledReason).toMatch(reason);
        expect(job()).toMatchObject({ status: 'REQUESTED', techId: null, vanId: null, scheduledStart: null, scheduledEnd: null, reminder24hSentAt: null });
        expect(notificationService.notifyCustomer).not.toHaveBeenCalled();
        expect(notificationService.notifyUser).not.toHaveBeenCalled();
    });

    it('leaves the assignment of a completed job alone', async () => {
        seedJob({ status: 'COMPLETED', scheduledStart: new Date(Date.now() - DAY) });
        expect((await reopen()).body.data).toMatchObject({ unscheduledReason: null, job: { status: 'ASSIGNED', techId: THEMBA } });
        expect(notificationService.notifyCustomer).not.toHaveBeenCalled();
    });
});

describe('POST /jobs/quick over a clash', () => {
    const book = (role: string, over: object = {}) => request(app).post('/jobs/quick').set('Authorization', as(role)).send({
        customerName: 'Acme', existingCustomerId: CUSTOMER, existingPropertyId: PROPERTY, title: 'Emergency',
        techId: THEMBA, scheduledStart: START.toISOString(), scheduledEnd: plus(1).toISOString(), ...over,
    });

    it('answers like the board, then books and audits it when told to', async () => {
        seedBusy();
        const clash = await book('OFFICE');
        expect(clash.status).toBe(409);
        expect(clash.body).toMatchObject({ code: 'SCHEDULE_CONFLICT', canOverride: true, conflicts: [expect.objectContaining({ jobId: BUSY })] });
        const booked = await book('OFFICE', { allowOverlap: true });
        expect(booked.status).toBe(201);
        expect(fakePrisma.auditLog.rows.some((a: any) => a.entityId === booked.body.data.job.id && /OVER/.test(a.action))).toBe(true);
    });

    it('is not offered to, or accepted from, a role that may not dispatch', async () => {
        seedBusy();
        expect((await book('CSR')).body).toMatchObject({ code: 'SCHEDULE_CONFLICT', canOverride: false });
        expect((await book('CSR', { allowOverlap: true })).status).toBe(403);
        expect(fakePrisma.job.rows).toHaveLength(1);
    });
});

describe('office-only notes', () => {
    const add = (auth: string, body: object) => request(app).post(`/jobs/${JOB}/notes`).set('Authorization', auth).send(body);
    const seen = async (auth: string) => (await request(app).get(`/jobs/${JOB}`).set('Authorization', auth)).body.data.job.notes;
    const messages = (notes: any[]) => notes.map((n) => n.message).sort();

    it('reach the office but no technician, on any screen or live update', async () => {
        seedJob();
        await add(as('OFFICE'), { message: 'Owes us from March' });
        await add(as('OFFICE'), { message: 'Dog in the yard', officeOnly: false });
        const byTech = await add(as('TECHNICIAN', THEMBA), { message: 'Valve replaced', officeOnly: true });
        expect(byTech.status).toBe(201);
        expect(byTech.body.data.note).not.toHaveProperty('officeOnly');

        const office = await seen(as('OFFICE'));
        expect(messages(office)).toEqual(['Dog in the yard', 'Owes us from March', 'Valve replaced']);
        expect(office.filter((n: any) => n.officeOnly).map((n: any) => n.message)).toEqual(['Owes us from March']);

        const field = await seen(as('TECHNICIAN', THEMBA));
        expect(messages(field)).toEqual(['Dog in the yard', 'Valve replaced']);
        expect(JSON.stringify(field)).not.toContain('officeOnly');
        const assigned = await request(app).get('/jobs/assigned/me').set('Authorization', as('TECHNICIAN', THEMBA));
        expect(JSON.stringify(assigned.body)).toContain('Dog in the yard');
        expect(JSON.stringify(assigned.body)).not.toContain('March');

        const live = vi.mocked(socketService.emitToCompany).mock.calls.filter(([, event]) => event === 'job:note:added');
        expect(live.map(([, , data]: any) => [data.message, data.officeOnly ?? false])).toEqual([
            ['Owes us from March', true], ['Dog in the yard', false], ['Valve replaced', false],
        ]);
    });

    it('stay out of the history a technician sees at the same address', async () => {
        seedJob();
        fakePrisma.job.seed([{ id: BUSY, companyId: COMPANY, customerId: CUSTOMER, propertyId: PROPERTY, techId: LERATO, vanId: null, status: 'COMPLETED', title: 'Earlier visit', actualEnd: new Date('2026-11-01'), lineItems: [], photos: [] }]);
        await request(app).post(`/jobs/${BUSY}/notes`).set('Authorization', as('OFFICE')).send({ message: 'Slow payer' });
        const history = async (auth: string) => {
            const res = await request(app).get(`/jobs/${JOB}/site-history`).set('Authorization', auth);
            expect(res.status).toBe(200);
            return JSON.stringify(res.body);
        };
        expect(await history(as('OFFICE'))).toContain('Slow payer');
        expect(await history(as('TECHNICIAN', THEMBA))).not.toContain('Slow payer');
    });
});

describe('PATCH /jobs/:id/line-items/:itemId by the office', () => {
    const price = (body: object) => request(app).patch(`/jobs/${JOB}/line-items/${LINE}`).set('Authorization', as('OFFICE')).send(body);
    const line = () => fakePrisma.jobLineItem.rows[0];
    beforeEach(() => {
        seedJob();
        fakePrisma.jobLineItem.seed([{ id: LINE, jobId: JOB, name: 'Labour', quantity: 1, unitPrice: 300, total: 300 }]);
    });

    it('changes the quantity and the price', async () => {
        expect((await price({ quantity: 2, unitPrice: 450 })).status).toBe(200);
        expect(line()).toMatchObject({ quantity: 2, unitPrice: 450, total: 900 });
    });

    it('is refused once the job is invoiced', async () => {
        fakePrisma.invoice.seed([{ id: 'inv_1', companyId: COMPANY, jobId: JOB, status: 'SENT', total: 300, balance: 300 }]);
        expect((await price({ quantity: 2, unitPrice: 450 })).status).toBe(409);
        expect(line()).toMatchObject({ quantity: 1, unitPrice: 300, total: 300 });
    });
});
