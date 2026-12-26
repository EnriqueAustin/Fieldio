import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { ownerSummaryRouter } from '../src/routes/ownerSummary';
import { analyticsService } from '../src/modules/analytics/analytics.service';
import { emailService, type OwnerMessage } from '../src/services/notifications/email.service';
import { weeklySummaryService } from '../src/modules/owner-emails/weekly-summary.service';
import { composeWeeklySummary, isSummaryTime, lastFullWeek, type WeekFigures } from '../src/modules/owner-emails/weekly-summary';

const db = fakePrisma as any;
const CO = 'company_1';
const OTHER = 'company_2';
const SA = 'Africa/Johannesburg';
const sa = (local: string) => new Date(`${local}+02:00`);
const MONDAY = sa('2026-12-21T07:05:00');
const ON = { ownerSummary: { enabled: true } };

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/owner-summary', ownerSummaryRouter);
app.use(errorHandler);

let send: ReturnType<typeof vi.spyOn>;
const outbox = () => send.mock.calls.map(([to, message]: any) => ({ to, message: message as OwnerMessage }));
const text = (m: OwnerMessage) => m.paragraphs.map((p) => p.map((l) => [l.label, l.text].filter(Boolean).join(' ')).join('\n')).join('\n\n');
const person = (id: string, companyId: string, over: object = {}) => ({
    id, companyId, role: 'ADMIN', status: 'ACTIVE', email: `${id}@qa.test`, firstName: 'Riaan', weeklySummaryEmail: true, ...over,
});

beforeEach(() => {
    db.$reset();
    send = vi.spyOn(emailService, 'sendToOwner').mockResolvedValue({ ok: true, id: 'x' });
    db.company.seed([
        { id: CO, name: 'Mthembu Plumbing', billingStatus: 'PAID', settings: ON },
        { id: OTHER, name: 'Other Co', billingStatus: 'PAID', settings: ON },
    ]);
    db.user.seed([
        person('owner', CO),
        person('partner', CO, { firstName: 'Lindiwe', weeklySummaryEmail: false }),
        person('left', CO, { status: 'DEACTIVATED' }),
        ...['OFFICE', 'DISPATCHER', 'TECHNICIAN', 'ACCOUNTANT'].map((role) => person(role.toLowerCase(), CO, { role })),
        person('other_owner', OTHER, { firstName: 'Sipho' }),
    ]);
    db.payment.seed([
        { id: 'p1', companyId: CO, status: 'SUCCEEDED', amount: 18000, paidAt: sa('2026-12-14T00:00:00') },
        { id: 'p2', companyId: CO, status: 'SUCCEEDED', amount: 1000, paidAt: sa('2026-12-20T23:59:00') },
        { id: 'p3', companyId: CO, status: 'SUCCEEDED', amount: 12300, paidAt: sa('2026-12-13T23:59:00') },
        { id: 'p4', companyId: CO, status: 'SUCCEEDED', amount: 99, paidAt: sa('2026-12-21T00:00:00') },
        { id: 'p5', companyId: OTHER, status: 'SUCCEEDED', amount: 777, paidAt: sa('2026-12-16T10:00:00') },
    ]);
    db.refund.seed([{ id: 'r1', companyId: CO, amount: 550, refundedAt: sa('2026-12-15T10:00:00') }]);
    db.invoice.seed([
        { id: 'i1', companyId: CO, status: 'SENT', balance: 23672.75, total: 23672.75, dueDate: sa('2099-01-01T00:00:00'), createdAt: sa('2026-12-01T00:00:00') },
        { id: 'i2', companyId: CO, status: 'OVERDUE', balance: 37133.5, total: 37133.5, dueDate: sa('2026-01-01T00:00:00'), createdAt: sa('2026-12-01T00:00:00') },
    ]);
});
afterEach(() => vi.restoreAllMocks());

describe('who gets it and when', () => {
    it('goes to each active owner with the same figures as the Business tab', async () => {
        expect(await weeklySummaryService.runSweep(MONDAY)).toEqual({ sent: 2 });
        const { week } = lastFullWeek(MONDAY, SA);
        const tab = await analyticsService.getPeriodSummary(CO, week);
        expect(tab).toMatchObject({ cashCollected: 18450, outstanding: { amount: 60806.25, count: 2, overdueAmount: 37133.5, overdueCount: 1 } });

        const mine = outbox().find((m: any) => m.to === 'owner@qa.test')!.message;
        expect(mine.subject).toBe('Your week at Mthembu Plumbing: R 18 450,00 in, R 37 133,50 overdue');
        expect(text(mine)).toContain('Hi Riaan,');
        expect(text(mine)).toContain('Here is your week, 14 to 20 December.');
        expect(text(mine)).toContain('Money in: R 18 450,00 (the week before: R 12 300,00)');
        expect(text(mine)).toContain('Unpaid invoices: R 60 806,25 on 2 invoices\nOverdue: R 37 133,50 on 1 invoice\n');
    });

    it('never shows one company to another, and never reaches staff, leavers or an owner who said no', async () => {
        await weeklySummaryService.runSweep(MONDAY);
        expect(outbox().map((m: any) => m.to).sort()).toEqual(['other_owner@qa.test', 'owner@qa.test']);
        const theirs = outbox().find((m: any) => m.to === 'other_owner@qa.test')!.message;
        expect(theirs.subject).toBe('Your week at Other Co: R 777,00 in');
        expect(JSON.stringify(theirs)).not.toMatch(/18 450|Mthembu|60 806/);
    });

    it('is off until an owner turns it on, and skips read-only companies', async () => {
        db.company.rows[0].settings = {};
        Object.assign(db.company.rows[1], { billingStatus: 'TRIAL', trialEndsAt: sa('2026-12-20T23:59:59') });
        expect(await weeklySummaryService.runSweep(MONDAY)).toEqual({ sent: 0 });
    });

    it('sends once a week, even when two sweeps overlap', async () => {
        await Promise.all([weeklySummaryService.runSweep(MONDAY), weeklySummaryService.runSweep(MONDAY)]);
        await weeklySummaryService.runSweep(sa('2026-12-21T11:45:00'));
        expect(send).toHaveBeenCalledTimes(2);
        await weeklySummaryService.runSweep(sa('2026-12-28T07:00:00'));
        expect(outbox().filter((m: any) => m.to === 'owner@qa.test')).toHaveLength(2);
    });

    it('tries a refused email once more, and never repeats one cut off by a restart', async () => {
        db.company.rows.splice(1);
        send.mockResolvedValue({ ok: false, error: 'refused' });
        for (let i = 0; i < 4; i++) await weeklySummaryService.runSweep(MONDAY);
        expect(send).toHaveBeenCalledTimes(2);
        expect(db.ownerEmail.rows).toMatchObject([{ status: 'FAILED', attempts: 2 }]);

        send.mockClear();
        Object.assign(db.ownerEmail.rows[0], { status: 'SENDING', attempts: 1 });
        await weeklySummaryService.runSweep(MONDAY);
        expect(send).not.toHaveBeenCalled();
    });

    it('goes out from Monday 07:00 until noon in the company’s own time zone', () => {
        const at = (local: string) => isSummaryTime(sa(local), SA);
        expect(['2026-12-21T06:59:00', '2026-12-21T07:00:00', '2026-12-21T11:59:00', '2026-12-21T12:00:00', '2026-12-22T08:00:00'].map(at))
            .toEqual([false, true, true, false, false]);
        expect(isSummaryTime(new Date('2026-12-21T07:30:00Z'), 'Europe/London')).toBe(true);
        expect(isSummaryTime(new Date('2026-12-21T05:30:00Z'), 'Europe/London')).toBe(false);
    });

    it('covers Monday to Sunday across a month and a year end', () => {
        const { week, before, key } = lastFullWeek(sa('2027-01-04T07:00:00'), SA);
        expect(week).toEqual({ from: sa('2026-12-28T00:00:00'), to: new Date(sa('2027-01-04T00:00:00').getTime() - 1) });
        expect(before.from).toEqual(sa('2026-12-21T00:00:00'));
        expect(before.to.getTime()).toBe(week.from.getTime() - 1);
        expect(key).toBe('2026-12-28');
    });
});

describe('wording', () => {
    const none = { amount: 0, count: 0, overdueAmount: 0, overdueCount: 0 };
    const compose = (over: Partial<WeekFigures>, now = MONDAY) =>
        composeWeeklySummary(
            { moneyIn: 100, moneyInBefore: 0, unpaid: none, jobsDone: 9, notInvoiced: 0, ...over },
            { name: 'Mthembu Plumbing', tz: SA, currency: 'ZAR' },
            lastFullWeek(now, SA).week,
        );

    it('one of something', () => {
        const body = text(compose({ notInvoiced: 1, unpaid: { amount: 5, count: 1, overdueAmount: 0, overdueCount: 0 } })!);
        expect(body).toContain('on 1 invoice\n');
        expect(body).toContain('1 finished job still needs an invoice.');
        expect(text(compose({ notInvoiced: 3 })!)).toContain('3 finished jobs still need an invoice.');
    });

    it('nothing unpaid, nothing overdue, nothing the week before', () => {
        const message = compose({})!;
        expect(message.subject).toBe('Your week at Mthembu Plumbing: R 100,00 in');
        expect(text(message)).toContain('Unpaid invoices: none. Everyone has paid.');
        expect(text(message)).not.toMatch(/Overdue|week before|need an invoice/);
        expect(message.button).toBeUndefined();
    });

    it('a quiet week, with and without money owed', () => {
        const unpaid = { amount: 500, count: 1, overdueAmount: 0, overdueCount: 0 };
        const body = text(compose({ moneyIn: 0, jobsDone: 0, unpaid })!);
        expect(body).toContain('It was a quiet week: no payments and no finished jobs.');
        expect(body).toContain('Unpaid invoices: R 500,00 on 1 invoice');
        expect(body).not.toMatch(/Money in|Jobs done/);
        expect(compose({ moneyIn: 0, jobsDone: 0 })).toBeNull();
    });

    it('refunds larger than payments, and a week over a year end', () => {
        expect(text(compose({ moneyIn: -500 })!)).toContain('Money in: R -500,00 after refunds');
        expect(text(compose({}, sa('2027-01-04T07:00:00'))!)).toContain('Here is your week, 28 December to 3 January.');
    });
});

describe('settings and preview', () => {
    const as = (role: any, userId = 'owner', companyId = CO) => authHeader({ role, companyId, userId });

    it('only an owner can see it, change it or ask for a preview', async () => {
        for (const role of ['OFFICE', 'DISPATCHER', 'ACCOUNTANT', 'TECHNICIAN']) {
            const auth = as(role, role.toLowerCase());
            expect((await request(app).get('/owner-summary').set('Authorization', auth)).status).toBe(403);
            expect((await request(app).put('/owner-summary').set('Authorization', auth).send({ enabled: true })).status).toBe(403);
            expect((await request(app).post('/owner-summary/preview').set('Authorization', auth)).status).toBe(403);
        }
        expect(send).not.toHaveBeenCalled();
    });

    it('the company switch and the personal one are separate, and other settings stay', async () => {
        db.company.rows[0].settings = { contact: { phone: '011' } };
        const first = await request(app).get('/owner-summary').set('Authorization', as('ADMIN'));
        expect(first.body.data).toEqual({ enabled: false, sendToMe: true, email: 'owner@qa.test' });
        const on = await request(app).put('/owner-summary').set('Authorization', as('ADMIN')).send({ enabled: true });
        expect(on.body.data).toMatchObject({ enabled: true, sendToMe: true });
        const mine = await request(app).put('/owner-summary').set('Authorization', as('ADMIN')).send({ sendToMe: false });
        expect(mine.body.data).toMatchObject({ enabled: true, sendToMe: false });
        expect(db.company.rows[0].settings.contact.phone).toBe('011');
        expect(db.user.rows.find((u: any) => u.id === 'other_owner').weeklySummaryEmail).toBe(true);
    });

    it('a preview goes to the owner who asked, before it is switched on, and does not use up the week', async () => {
        db.company.rows[0].settings = {};
        const res = await request(app).post('/owner-summary/preview').set('Authorization', as('ADMIN'));
        expect(res.body.data).toEqual({ sent: true, email: 'owner@qa.test' });
        expect(outbox()).toHaveLength(1);
        expect(outbox()[0].message.subject).toMatch(/^Preview: Your week at Mthembu Plumbing/);
        expect(db.ownerEmail.rows).toHaveLength(0);
    });

    it('says so when a preview has nothing to show or could not be sent', async () => {
        send.mockResolvedValue({ ok: false, error: 'refused' });
        expect((await request(app).post('/owner-summary/preview').set('Authorization', as('ADMIN'))).status).toBe(502);
        for (const table of ['payment', 'invoice', 'refund']) db[table].rows = [];
        const res = await request(app).post('/owner-summary/preview').set('Authorization', as('ADMIN'));
        expect(res.body.data).toMatchObject({ sent: false });
    });
});
