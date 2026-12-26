import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/notifications/notification.service', async (original) => {
    const actual = await original<typeof import('../src/services/notifications/notification.service')>();
    return {
        ...actual,
        notificationService: { ...actual.notificationService, notifyCustomer: vi.fn().mockResolvedValue({ channels: ['EMAIL'] }) },
    };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { bookingsRouter } from '../src/routes/bookings';
import { leadsRouter } from '../src/routes/leads';
import { portalService } from '../src/modules/portal/portal.service';
import { isQuoteExpired, quoteEndsAt } from '../src/modules/estimates/quote-expiry';
import { companySettingsSchema } from '../src/modules/company/company-settings';

const db = fakePrisma as any;
const DAY = 86_400_000;
const CO = 'company_1';
const app = buildTestApp();
const intake = express();
intake.use(express.json());
intake.use(deserializeUser);
intake.use('/bookings', bookingsRouter);
intake.use('/leads', leadsRouter);
intake.use(errorHandler);
const office = authHeader({ role: 'OFFICE', companyId: CO });
const line = { name: 'Geyser', quantity: 1, unitPrice: 1000, total: 1000, type: 'SERVICE' };

/** Midnight in Johannesburg, `days` days from today there. */
const saMidnight = (days: number) => {
    const today = new Date(Date.now() + 2 * 3_600_000);
    return Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days) - 2 * 3_600_000;
};
const time = (value: unknown) => new Date(value as string).getTime();
const quote = (id: string) => db.estimate.rows.find((e: any) => e.id === id);
const useDays = (validityDays: number) => {
    db.company.rows[0].settings = { ...db.company.rows[0].settings, quoting: { validityDays } };
};
const create = async (over: object = {}) => {
    const res = await request(app).post('/finance/estimates').set('Authorization', office)
        .send({ customerId: 'cust_1', items: [line], total: 1000, ...over });
    expect(res.status).toBe(201);
    return res.body.data.estimate;
};
const send = (id: string) => request(app).post(`/finance/estimates/${id}/send`).set('Authorization', office);
const seedQuote = (over: object) =>
    db.estimate.seed([{ id: 'q', companyId: CO, customerId: 'cust_1', status: 'DRAFT', items: [line], total: 1000, sentAt: null, createdAt: new Date(), ...over }]);
const lastLink = () => db.customerPortalToken.rows.at(-1);

beforeEach(() => {
    db.$reset();
    db.company.seed([{ id: CO, name: 'Mthembu Plumbing', billingStatus: 'PAID', settings: { fieldQuoting: { enabled: true } } }]);
    db.customer.seed([{ id: 'cust_1', companyId: CO, name: 'Thabo', email: 't@qa.test', deletedAt: null }]);
    db.job.seed([{ id: 'job_1', companyId: CO, customerId: 'cust_1', techId: 'user_test', deletedAt: null }]);
});

describe('the default valid-until date', () => {
    it('is 30 days ahead, or the number of days the company chose', async () => {
        expect(time((await create()).validUntil)).toBe(saMidnight(30));
        useDays(14);
        expect(time((await create()).validUntil)).toBe(saMidnight(14));
    });

    it('gives way to a date the office picks, and to no date at all', async () => {
        const picked = new Date(saMidnight(5)).toISOString();
        expect(time((await create({ validUntil: picked })).validUntil)).toBe(saMidnight(5));
        expect((await create({ validUntil: null })).validUntil).toBeNull();
    });

    it('covers a technician quoting on site', async () => {
        useDays(10);
        const res = await request(app).post('/finance/estimates/field')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: CO, userId: 'user_test' }))
            .send({ jobId: 'job_1', items: [{ name: 'Valve', quantity: 1, type: 'MATERIAL' }] });
        expect(res.status).toBe(201);
        const saved = quote(res.body.data.estimate.id);
        expect(saved.status).toBe('SENT');
        expect(time(saved.validUntil)).toBe(saMidnight(10));
    });

    it('covers quotes started from a lead, a booking and a revision', async () => {
        db.bookingRequest.seed([{ id: 'b1', companyId: CO, customerId: 'cust_1', name: 'Thabo', phone: '0821234567', email: 't@qa.test', description: 'Quote please', status: 'NEW' }]);
        seedQuote({ status: 'DECLINED', validUntil: new Date(saMidnight(-40)) });

        const lead = await request(intake).post('/leads/cust_1/convert').set('Authorization', office).send({ target: 'QUOTE' });
        const booking = await request(intake).post('/bookings/b1/convert-quote').set('Authorization', office).send({});
        const revised = await request(app).post('/finance/estimates/q/revise').set('Authorization', office);
        expect([lead.status, booking.status, revised.status]).toEqual([201, 201, 201]);
        for (const id of [lead.body.data.estimateId, booking.body.data.estimate.id, revised.body.data.estimate.id]) {
            expect(time(quote(id).validUntil)).toBe(saMidnight(30));
        }
        expect(time(quote('q').validUntil)).toBe(saMidnight(-40));
    });

    it('only accepts 1 to 365 days', () => {
        const parse = (validityDays: number) => companySettingsSchema.safeParse({ quoting: { validityDays } }).success;
        expect([0, 1, 365, 366, 1.5].map(parse)).toEqual([false, true, true, false, false]);
    });
});

describe('sending keeps the date', () => {
    it('on the first send and on a re-send', async () => {
        const { id } = await create();
        for (let i = 0; i < 2; i++) {
            expect((await send(id)).status).toBe(200);
            expect(time(quote(id).validUntil)).toBe(saMidnight(30));
        }
    });

    it('leaves a quote without a date alone', async () => {
        seedQuote({ validUntil: null });
        await send('q');
        expect(quote('q')).toMatchObject({ status: 'SENT', validUntil: null });
    });

    it('gives a draft that waited past its date the same number of days again', async () => {
        const createdAt = new Date(Date.now() - 40 * DAY);
        seedQuote({ createdAt, validUntil: new Date(createdAt.getTime() + 30 * DAY) });
        await send('q');
        expect(isQuoteExpired(quote('q'))).toBe(false);
        expect(Math.round((time(quote('q').validUntil) - Date.now()) / DAY)).toBe(30);
    });

    it('an old draft can be corrected without touching its lapsed date, but not given another past one', async () => {
        const lapsed = new Date(Date.now() - 10 * DAY);
        seedQuote({ createdAt: new Date(Date.now() - 40 * DAY), validUntil: lapsed });
        const edit = (validUntil: Date) => request(app).patch('/finance/estimates/q').set('Authorization', office)
            .send({ items: [{ name: 'Geyser', quantity: 1, unitPrice: 900 }], validUntil: validUntil.toISOString() });
        expect((await edit(lapsed)).status).toBe(200);
        expect((await edit(new Date(Date.now() - 5 * DAY))).status).toBe(400);
    });

    it('editing without mentioning the date keeps it, and clearing it clears it', async () => {
        const { id } = await create();
        const items = [{ name: 'Geyser', quantity: 1, unitPrice: 900 }];
        const edit = (body: object) => request(app).patch(`/finance/estimates/${id}`).set('Authorization', office).send({ items, ...body });
        await edit({});
        expect(time(quote(id).validUntil)).toBe(saMidnight(30));
        await edit({ validUntil: null });
        expect(quote(id).validUntil).toBeNull();
    });
});

describe('the customer link outlives the quote', () => {
    it.each([30, 90, 365])('with a quote valid for %i days', async (days) => {
        useDays(days);
        const { id } = await create();
        await send(id);
        expect(time(lastLink().expiresAt)).toBeGreaterThan(quoteEndsAt(quote(id).validUntil)!.getTime());
    });

    it('for a link that is not for one quote, but shows an open one', async () => {
        seedQuote({ status: 'SENT', sentAt: new Date(), validUntil: new Date(saMidnight(60)) });
        await portalService.generatePortalLink('cust_1', CO);
        expect(time(lastLink().expiresAt)).toBeGreaterThan(saMidnight(61));
    });

    it('stays at 30 days when no open quote needs longer', async () => {
        seedQuote({ status: 'APPROVED', validUntil: new Date(saMidnight(90)) });
        db.estimate.seed([{ id: 'elsewhere', companyId: 'company_2', customerId: 'cust_1', status: 'SENT', validUntil: new Date(saMidnight(90)) }]);
        await portalService.generatePortalLink('cust_1', CO);
        expect(Math.round((time(lastLink().expiresAt) - Date.now()) / DAY)).toBe(30);
    });

    it('lasts a year for a quote without a date', async () => {
        seedQuote({ validUntil: null });
        await send('q');
        expect(Math.round((time(lastLink().expiresAt) - Date.now()) / DAY)).toBe(365);
    });
});
