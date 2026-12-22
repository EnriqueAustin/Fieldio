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
import { jobRouter } from '../src/routes/jobs';
import { notificationService } from '../src/services/notifications/notification.service';
import { resetNotifyCoalescing, setNotifyCoalesceWindow } from '../src/modules/scheduling/notify-coalesce';

const app: Express = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/jobs', jobRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const PROPERTY_ID = '22222222-2222-4222-8222-222222222222';
const TECH_A = '33333333-3333-4333-8333-333333333333';
const TECH_B = '44444444-4444-4444-8444-444444444444';
const office = () => authHeader({ role: 'OFFICE', userId: 'office_1', companyId: COMPANY });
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
    fakePrisma.customer.seed([{ id: CUSTOMER_ID, companyId: COMPANY, name: 'Pillay' }]);
    fakePrisma.property.seed([{ id: PROPERTY_ID, companyId: COMPANY, customerId: CUSTOMER_ID, addressLine1: '1 Main Rd', city: 'Durban', state: 'KZN', zip: '4001' }]);
    fakePrisma.user.seed([
        { id: TECH_A, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Sipho', email: 'a@x.test', skills: [] },
        { id: TECH_B, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Thandi', email: 'b@x.test', skills: [] },
    ]);
    fakePrisma.job.seed([{
        id: 'job_1', companyId: COMPANY, customerId: CUSTOMER_ID, propertyId: PROPERTY_ID, techId: TECH_A, vanId: null,
        status: 'ASSIGNED', title: 'Geyser', deletedAt: null,
        scheduledStart: new Date('2026-12-23T07:00:00Z'), scheduledEnd: new Date('2026-12-23T08:00:00Z'),
    }]);
});

afterEach(() => resetNotifyCoalescing());

describe('schedule warnings on job edit and quick create', () => {
    it('PATCH /jobs/:id warns about a public holiday but still saves', async () => {
        const res = await request(app).patch('/jobs/job_1').set('Authorization', office())
            .send({ scheduledStart: '2026-12-25T08:00:00.000Z', scheduledEnd: '2026-12-25T09:00:00.000Z' });
        expect(res.status).toBe(200);
        expect(res.body.data.warnings.map((w: { code: string }) => w.code)).toEqual(['PUBLIC_HOLIDAY']);
    });

    it('PATCH /jobs/:id returns no warnings when the schedule is not touched', async () => {
        const res = await request(app).patch('/jobs/job_1').set('Authorization', office()).send({ title: 'Geyser leak' });
        expect(res.status).toBe(200);
        expect(res.body.data.warnings).toEqual([]);
    });

    it('POST /jobs/quick warns about an out-of-hours slot', async () => {
        const res = await request(app).post('/jobs/quick').set('Authorization', office()).send({
            customerName: 'Pillay', title: 'Tap', existingCustomerId: CUSTOMER_ID, existingPropertyId: PROPERTY_ID,
            scheduledStart: '2026-12-23T02:00:00.000Z', scheduledEnd: '2026-12-23T03:00:00.000Z',
        });
        expect(res.status).toBe(201);
        expect(res.body.data.warnings.map((w: { code: string }) => w.code)).toEqual(['OUTSIDE_HOURS']);
    });
});

describe('job edit pushes are coalesced', () => {
    it('collapses repeated reassignments of the same job to one tech into one trailing push', async () => {
        vi.useFakeTimers();
        setNotifyCoalesceWindow(20_000);
        try {
            const reassign = (techId: string) =>
                request(app).patch('/jobs/job_1').set('Authorization', office()).send({ techId });
            await reassign(TECH_B);
            await reassign(TECH_A);
            await reassign(TECH_B);
            expect(notifyUser.mock.calls.filter(([id]) => id === TECH_B)).toHaveLength(1);
            expect(notifyUser.mock.calls.filter(([id]) => id === TECH_A)).toHaveLength(1);
        } finally {
            vi.useRealTimers();
        }
    });
});
