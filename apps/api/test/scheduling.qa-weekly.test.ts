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
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(async () => undefined), notify: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { schedulingRouter } from '../src/routes/scheduling';
import { notificationService } from '../src/services/notifications/notification.service';
import { resetNotifyCoalescing, sendCoalesced, setNotifyCoalesceWindow } from '../src/modules/scheduling/notify-coalesce';

const app: Express = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/schedule', schedulingRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const dispatcher = () => authHeader({ role: 'DISPATCHER', userId: 'disp_1', companyId: COMPANY });
const notifyUser = vi.mocked(notificationService.notifyUser);

const weekdays = { open: true, start: '07:30', end: '17:00' };
const settings = {
    businessHours: {
        mon: weekdays, tue: weekdays, wed: weekdays, thu: weekdays, fri: weekdays,
        sat: { open: false, start: '08:00', end: '13:00' },
        sun: { open: false, start: '08:00', end: '17:00' },
    },
};

beforeEach(() => {
    fakePrisma.$reset();
    vi.clearAllMocks();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings }]);
});

describe('schedule warnings on PATCH /schedule/jobs/:id', () => {
    const seed = () => {
        fakePrisma.user.seed([{ id: 'tech_1', companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Sipho', skills: [] }]);
        fakePrisma.job.seed([{
            id: 'job_1', companyId: COMPANY, customerId: 'c1', techId: 'tech_1', vanId: null, status: 'ASSIGNED', title: 'Geyser',
            scheduledStart: new Date('2026-12-24T07:00:00Z'), scheduledEnd: new Date('2026-12-24T08:00:00Z'),
        }]);
    };
    const patch = (body: Record<string, unknown>) =>
        request(app).patch('/schedule/jobs/job_1').set('Authorization', dispatcher()).send(body);

    it('saves a Christmas Day booking and warns instead of blocking', async () => {
        seed();
        const res = await patch({ scheduledStart: '2026-12-25T08:00:00.000Z', scheduledEnd: '2026-12-25T09:00:00.000Z' });
        expect(res.status).toBe(200);
        expect(res.body.data.warnings.map((w: { code: string }) => w.code)).toEqual(['PUBLIC_HOLIDAY']);
    });

    it('warns once about a company closed date and still saves', async () => {
        seed();
        fakePrisma.company.rows[0].settings = { ...settings, closedDates: [{ date: '2026-12-29', reason: 'Builders holiday' }] };
        const res = await patch({ scheduledStart: '2026-12-29T02:00:00.000Z', scheduledEnd: '2026-12-29T03:00:00.000Z' });
        expect(res.status).toBe(200);
        expect(res.body.data.warnings).toEqual([
            { code: 'CLOSED_DATE', message: expect.stringContaining('marked as a closed day (Builders holiday)') },
        ]);
    });

    it('warns about an out-of-hours slot', async () => {
        seed();
        const res = await patch({ scheduledStart: '2026-12-24T02:00:00.000Z', scheduledEnd: '2026-12-24T03:00:00.000Z' });
        expect(res.body.data.warnings.map((w: { code: string }) => w.code)).toEqual(['OUTSIDE_HOURS']);
    });

    it('has no warnings for a normal slot, nor for a tech-only change', async () => {
        seed();
        const ok = await patch({ scheduledStart: '2026-12-23T08:00:00.000Z', scheduledEnd: '2026-12-23T09:00:00.000Z' });
        expect(ok.body.data.warnings).toEqual([]);
        const techOnly = await patch({ techId: 'tech_1' });
        expect(techOnly.body.data.warnings).toEqual([]);
    });
});

describe('GET /schedule/jobs/:id/suggest-techs slots', () => {
    const tech = (id: string, firstName: string) => ({
        id, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName, lastName: 'T', email: `${id}@x.test`, skills: [],
    });

    it('offers the job\'s own slot to a free tech, and a later free slot to a booked one', async () => {
        const day = '2030-01-02';
        const at = (hhmm: string) => new Date(`${day}T${hhmm}:00+02:00`);
        fakePrisma.user.seed([tech('free', 'Free'), tech('busy', 'Busy')]);
        fakePrisma.property.seed([{ id: 'p1', companyId: COMPANY, geoLat: -26.1076, geoLng: 28.0567 }]);
        fakePrisma.job.seed([
            { id: 'target', companyId: COMPANY, deletedAt: null, status: 'REQUESTED', title: 'Drain', techId: null, vanId: null, propertyId: 'p1', scheduledStart: at('10:00'), scheduledEnd: at('11:00'), requiredSkills: [] },
            { id: 'other', companyId: COMPANY, deletedAt: null, status: 'ASSIGNED', title: 'Other', techId: 'busy', vanId: null, propertyId: 'p1', scheduledStart: at('10:00'), scheduledEnd: at('12:00'), requiredSkills: [] },
        ]);
        const res = await request(app).get('/schedule/jobs/target/suggest-techs').set('Authorization', dispatcher());

        expect(res.status).toBe(200);
        const free = res.body.data.candidates.find((c: { techId: string }) => c.techId === 'free');
        const busy = res.body.data.candidates.find((c: { techId: string }) => c.techId === 'busy');
        expect(free.suggestedSlot).toMatchObject({ source: 'job_slot', start: at('10:00').toISOString(), end: at('11:00').toISOString() });
        expect(busy.suggestedSlot === null || busy.suggestedSlot.source === 'next_free').toBe(true);
    });

    it('ranks a tech who is free right now first for an emergency with no time', async () => {
        fakePrisma.user.seed([tech('free', 'Free'), tech('busy', 'Busy')]);
        fakePrisma.property.seed([{ id: 'p1', companyId: COMPANY, geoLat: -26.1076, geoLng: 28.0567 }]);
        const now = Date.now();
        fakePrisma.job.seed([
            { id: 'target', companyId: COMPANY, deletedAt: null, status: 'REQUESTED', priority: 'EMERGENCY', title: 'Burst', techId: null, vanId: null, propertyId: 'p1', scheduledStart: null, scheduledEnd: null, requiredSkills: [] },
            { id: 'on_now', companyId: COMPANY, deletedAt: null, status: 'ON_SITE', title: 'Busy now', techId: 'busy', vanId: null, propertyId: 'p1', scheduledStart: new Date(now - 30 * 60_000), scheduledEnd: new Date(now + 4 * 3_600_000), requiredSkills: [] },
        ]);
        const res = await request(app).get('/schedule/jobs/target/suggest-techs').set('Authorization', dispatcher());

        const [first, second] = res.body.data.candidates;
        expect(first.techId).toBe('free');
        expect(first.suggestedSlot.source).toBe('free_now');
        expect(first.reasons[0]).toBe('Free now');
        expect(second.techId).toBe('busy');
        expect(second.suggestedSlot?.source).not.toBe('free_now');
    });
});

describe('GET /schedule/quote-requests', () => {
    const note = (id: string, entityId: string, kind: string, over: Record<string, unknown> = {}) => ({
        id, companyId: COMPANY, userId: 'tech_1', action: 'JOB_NOTE_ADDED', entityType: 'JOB', entityId,
        metadata: { message: 'Needs the whole drain line', kind }, createdAt: new Date(),
        user: { firstName: 'Lerato', lastName: 'M', email: 'l@x.test' }, ...over,
    });

    beforeEach(() => {
        fakePrisma.user.seed([{ id: 'tech_1', companyId: COMPANY, firstName: 'Lerato', lastName: 'M', email: 'l@x.test' }]);
        fakePrisma.job.seed([
            { id: 'j_open', companyId: COMPANY, title: 'Blocked drain', status: 'ON_SITE', customerId: 'c_vdm', customer: { name: 'Van der Merwe' }, estimate: { id: 'e_origin' } },
            { id: 'j_quoted', companyId: COMPANY, title: 'Geyser', status: 'ON_SITE', customerId: 'c_pillay', customer: { name: 'Pillay' } },
            { id: 'j_field', companyId: COMPANY, title: 'Drain', status: 'ON_SITE', customerId: 'c_naidoo', customer: { name: 'Naidoo' } },
            { id: 'j_cancelled', companyId: COMPANY, title: 'Old', status: 'CANCELED', customer: { name: 'X' }, estimate: null },
            { id: 'j_other_co', companyId: 'company_2', title: 'Theirs', status: 'ON_SITE', customer: { name: 'Y' }, estimate: null },
        ]);
        fakePrisma.auditLog.seed([
            note('a1', 'j_open', 'quote_request'),
            note('a2', 'j_quoted', 'quote_request'),
            note('a3', 'j_cancelled', 'quote_request'),
            note('a4', 'j_open', 'internal_note'),
            note('a5', 'j_other_co', 'quote_request', { companyId: 'company_2' }),
            note('a6', 'j_field', 'quote_request', { createdAt: new Date(Date.now() - 60_000) }),
        ]);
        fakePrisma.estimate.seed([
            // Quote the job was converted from: older than the request, so it doesn't close it.
            { id: 'e_origin', companyId: COMPANY, customerId: 'c_vdm', createdAt: new Date(Date.now() - 86_400_000), items: [] },
            { id: 'e_office', companyId: COMPANY, customerId: 'c_pillay', createdAt: new Date(Date.now() + 1000), items: [] },
            { id: 'e_fieldq', companyId: COMPANY, customerId: 'c_naidoo', createdAt: new Date(), items: [{ name: 'Pipe', sourceJobId: 'j_field' }] },
        ]);
    });

    it('lists only open requests in the caller\'s company, once per job', async () => {
        const res = await request(app).get('/schedule/quote-requests').set('Authorization', dispatcher());
        expect(res.status).toBe(200);
        expect(res.body.data.requests).toHaveLength(1);
        expect(res.body.data.requests[0]).toMatchObject({
            jobId: 'j_open', jobTitle: 'Blocked drain', customerName: 'Van der Merwe', requestedBy: 'Lerato M',
        });
    });

    it('can be narrowed to one job and is closed to technicians', async () => {
        const one = await request(app).get('/schedule/quote-requests?jobId=j_quoted').set('Authorization', dispatcher());
        expect(one.body.data.requests).toEqual([]);
        const tech = await request(app).get('/schedule/quote-requests').set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: COMPANY }));
        expect(tech.status).toBe(403);
    });
});

describe('sendCoalesced', () => {
    afterEach(() => {
        vi.useRealTimers();
        resetNotifyCoalescing();
    });

    it('sends the first change at once and collapses a burst into one follow-up', async () => {
        vi.useFakeTimers();
        setNotifyCoalesceWindow(20_000);
        const sent: string[] = [];
        const send = (label: string) => async () => void sent.push(label);

        await sendCoalesced('k', send('first'), vi.fn());
        await sendCoalesced('k', send('second'), vi.fn());
        await sendCoalesced('k', send('third'), vi.fn());
        expect(sent).toEqual(['first']);

        await vi.advanceTimersByTimeAsync(20_000);
        expect(sent).toEqual(['first', 'third']);

        await vi.advanceTimersByTimeAsync(60_000);
        await sendCoalesced('k', send('later'), vi.fn());
        expect(sent).toEqual(['first', 'third', 'later']);
    });

    it('keeps different jobs and people independent', async () => {
        vi.useFakeTimers();
        setNotifyCoalesceWindow(20_000);
        const sent: string[] = [];
        await sendCoalesced('a', async () => void sent.push('a'), vi.fn());
        await sendCoalesced('b', async () => void sent.push('b'), vi.fn());
        expect(sent).toEqual(['a', 'b']);
    });

    it('does not buzz a tech twice for two quick moves of the same job', async () => {
        vi.useFakeTimers();
        setNotifyCoalesceWindow(20_000);
        fakePrisma.user.seed([{ id: 'tech_1', companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Sipho', skills: [] }]);
        fakePrisma.job.seed([{
            id: 'job_1', companyId: COMPANY, customerId: 'c1', techId: 'tech_1', vanId: null, status: 'ASSIGNED', title: 'Geyser',
            scheduledStart: new Date('2026-12-23T08:00:00Z'), scheduledEnd: new Date('2026-12-23T09:00:00Z'),
        }]);
        const move = (start: string, end: string) =>
            request(app).patch('/schedule/jobs/job_1').set('Authorization', dispatcher()).send({ scheduledStart: start, scheduledEnd: end });

        await move('2026-12-23T10:00:00.000Z', '2026-12-23T11:00:00.000Z');
        await move('2026-12-23T12:00:00.000Z', '2026-12-23T13:00:00.000Z');
        expect(notifyUser).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(20_000);
        expect(notifyUser).toHaveBeenCalledTimes(2);
        expect(notifyUser.mock.calls[1][4]).toMatch(/14:00/);
    });
});
