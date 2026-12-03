import { beforeEach, describe, expect, it, vi } from 'vitest';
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
const { sendSms, sendWhatsapp, sendEmail } = vi.hoisted(() => ({
    sendSms: vi.fn(async (..._a: unknown[]) => undefined),
    sendWhatsapp: vi.fn(async (..._a: unknown[]) => undefined),
    sendEmail: vi.fn(async (..._a: unknown[]) => undefined),
}));
vi.mock('../src/services/notifications/sms.service', () => ({ smsService: { sendText: sendSms } }));
vi.mock('../src/services/notifications/whatsapp.service', () => ({
    whatsappService: { sendText: sendWhatsapp, isConfigured: () => false },
}));
vi.mock('../src/services/notifications/email.service', () => ({ emailService: { sendRaw: sendEmail } }));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { bookingsRouter, publicBookingsRouter } from '../src/routes/bookings';
import { isUrgentRequest, samePhone } from '../src/modules/bookings/booking-intake';

const COMPANY = 'company_1';
const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/public/bookings', publicBookingsRouter);
app.use('/bookings', bookingsRouter);
app.use(errorHandler);

const office = authHeader({ role: 'OFFICE', companyId: COMPANY, userId: 'office_1' });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
    fakePrisma.$reset();
    sendSms.mockClear();
    sendWhatsapp.mockClear();
    sendEmail.mockClear();
    fakePrisma.company.seed([
        { id: COMPANY, name: 'Mthembu Plumbing', settings: { notifications: { enabled: true } } },
    ]);
});

describe('urgency and phone matching', () => {
    it('flags emergencies from the tickbox or the wording', () => {
        expect(isUrgentRequest({ urgent: true })).toBe(true);
        expect(isUrgentRequest({ description: 'Pipe burst in garden, water spraying everywhere' })).toBe(true);
        expect(isUrgentRequest({ description: 'DB board is sparking' })).toBe(false);
        expect(isUrgentRequest({ description: 'Sparks coming from the plug' })).toBe(true);
        expect(isUrgentRequest({ serviceType: 'Tap repair', description: 'Dripping kitchen tap' })).toBe(false);
    });

    it('treats 082…, +27 82… and 27 82… as the same number', () => {
        expect(samePhone('082 123 4567', '+27 82 123 4567')).toBe(true);
        expect(samePhone('27821234567', '0821234567')).toBe(true);
        expect(samePhone('0821234567', '0831234567')).toBe(false);
        expect(samePhone('123', '123')).toBe(false);
    });
});

describe('POST /public/bookings/:companyId', () => {
    it('saves an urgent request and acknowledges it to the customer', async () => {
        const res = await request(app)
            .post(`/public/bookings/${COMPANY}`)
            .send({ name: 'Sarah Ngcobo', phone: '0821234567', email: 'sarah@example.co.za', description: 'Burst pipe, please come urgently!' });
        expect(res.status).toBe(201);
        expect(fakePrisma.bookingRequest.rows[0].urgent).toBe(true);
        await flush();
        expect(sendSms).toHaveBeenCalledWith('0821234567', expect.stringMatching(/Mthembu Plumbing.*urgent request/), COMPANY, 'booking_received');
        expect(sendEmail).toHaveBeenCalledWith('sarah@example.co.za', expect.stringContaining('Mthembu Plumbing'), expect.any(String), COMPANY);
    });

    it('sends nothing when the company switched customer messages off', async () => {
        fakePrisma.company.rows[0].settings = { notifications: { enabled: false } };
        const res = await request(app)
            .post(`/public/bookings/${COMPANY}`)
            .send({ name: 'Jabu', phone: '0821234567', description: 'Blocked kitchen drain' });
        expect(res.status).toBe(201);
        expect(fakePrisma.bookingRequest.rows[0].urgent).toBe(false);
        await flush();
        expect(sendSms).not.toHaveBeenCalled();
    });
});

describe('converting bookings', () => {
    const seedBooking = (over: Record<string, unknown> = {}) =>
        fakePrisma.bookingRequest.seed([
            {
                id: 'bk_1', companyId: COMPANY, status: 'NEW', customerId: null, urgent: false,
                name: 'Peter Okonkwo', email: null, phone: '+27 82 555 0101',
                addressLine1: '12 Oak Ave', city: 'Randburg', state: 'Gauteng', zip: '2194',
                serviceType: 'Geyser', description: 'Need a 150L geyser quoted', preferredDate: null,
                ...over,
            },
        ]);

    it('reuses an existing customer with the same number instead of duplicating them', async () => {
        fakePrisma.customer.seed([{ id: 'cust_peter', companyId: COMPANY, name: 'Peter O', phone: '082 555 0101', email: null }]);
        seedBooking({ urgent: true });
        const res = await request(app).post('/bookings/bk_1/convert').set('Authorization', office);
        expect(res.status).toBe(201);
        expect(fakePrisma.customer.rows).toHaveLength(1);
        expect(fakePrisma.job.rows[0]).toMatchObject({ customerId: 'cust_peter', priority: 'EMERGENCY' });
    });

    it('turns a quote request into a draft quote with the request on the customer record', async () => {
        seedBooking();
        const res = await request(app).post('/bookings/bk_1/convert-quote').set('Authorization', office);
        expect(res.status).toBe(201);
        expect(fakePrisma.estimate.rows).toHaveLength(1);
        expect(fakePrisma.estimate.rows[0]).toMatchObject({ companyId: COMPANY, status: 'DRAFT' });
        expect(fakePrisma.customerNote.rows[0].body).toBe('Need a 150L geyser quoted');
        expect(fakePrisma.job.rows).toHaveLength(0);
        expect(fakePrisma.bookingRequest.rows[0].status).toBe('CONVERTED');

        const again = await request(app).post('/bookings/bk_1/convert-quote').set('Authorization', office);
        expect(again.status).toBe(409);
        expect(fakePrisma.estimate.rows).toHaveLength(1);
    });

    it('refuses technicians', async () => {
        seedBooking();
        const res = await request(app)
            .post('/bookings/bk_1/convert-quote')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: COMPANY, userId: 't1' }));
        expect(res.status).toBe(403);
    });
});
