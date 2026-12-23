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
import { notificationService } from '../src/services/notifications/notification.service';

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
const OTHER_TECH = 'tech_2';
const OLD_START = '2026-11-20T08:00:00.000Z';
const NEW_START = '2026-11-20T12:00:00.000Z';
const NEW_END = '2026-11-20T13:00:00.000Z';
const notifyCustomer = vi.mocked(notificationService.notifyCustomer);

const asDispatcher = () => authHeader({ role: 'DISPATCHER', userId: 'disp_1', companyId: COMPANY });

const seed = () => {
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.user.seed([
        { id: TECH, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Sipho', skills: [] },
        { id: OTHER_TECH, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Thabo', skills: [] },
    ]);
    fakePrisma.job.seed([
        {
            id: 'job_1', companyId: COMPANY, customerId: 'cust_1', techId: TECH, vanId: null, status: 'ASSIGNED',
            title: 'Burst geyser',
            scheduledStart: new Date(OLD_START), scheduledEnd: new Date('2026-11-20T09:00:00.000Z'),
        },
    ]);
};

const patch = (body: Record<string, unknown>) =>
    request(app).patch('/schedule/jobs/job_1').set('Authorization', asDispatcher()).send(body);

beforeEach(() => {
    fakePrisma.$reset();
    vi.clearAllMocks();
});

describe('PATCH /schedule/jobs/:id customer reschedule notice', () => {
    it('texts the customer when the time moves and notifyCustomer is set', async () => {
        seed();
        const res = await patch({ scheduledStart: NEW_START, scheduledEnd: NEW_END, notifyCustomer: true });

        expect(res.status).toBe(200);
        expect(notifyCustomer).toHaveBeenCalledTimes(1);
        const [customerId, companyId, type, payload] = notifyCustomer.mock.calls[0];
        expect([customerId, companyId, type]).toEqual(['cust_1', COMPANY, 'JOB_RESCHEDULED']);
        expect(payload).toMatchObject({ jobTitle: 'Burst geyser' });
        expect(String((payload as { when: string }).when)).toMatch(/14:00/);
    });

    it('is opt-in: stays silent without the flag', async () => {
        seed();
        const res = await patch({ scheduledStart: NEW_START, scheduledEnd: NEW_END });

        expect(res.status).toBe(200);
        expect(notifyCustomer).not.toHaveBeenCalled();
    });

    it('does not text the customer for a tech-only swap', async () => {
        seed();
        const res = await patch({ techId: OTHER_TECH, notifyCustomer: true });

        expect(res.status).toBe(200);
        expect(notifyCustomer).not.toHaveBeenCalled();
    });

    it('does not text the customer when the same time is re-sent', async () => {
        seed();
        const res = await patch({ scheduledStart: OLD_START, techId: OTHER_TECH, notifyCustomer: true });

        expect(res.status).toBe(200);
        expect(notifyCustomer).not.toHaveBeenCalled();
    });

    describe('a visit booked for the first time', () => {
        const BOOKING = { scheduledStart: '2099-11-20T12:00:00.000Z', scheduledEnd: '2099-11-20T13:00:00.000Z' };
        const seedOpen = () => {
            seed();
            Object.assign(fakePrisma.job.rows[0], { techId: null, status: 'REQUESTED', scheduledStart: null, scheduledEnd: null });
        };
        const sentEvents = () => notifyCustomer.mock.calls.map((c) => (c[3] as { event: string }).event);

        it('sends the booking confirmation once, when it has both a person and a time', async () => {
            seedOpen();
            expect((await patch(BOOKING)).status).toBe(200);
            expect(notifyCustomer).not.toHaveBeenCalled();

            expect((await patch({ techId: TECH })).status).toBe(200);
            expect(sentEvents()).toEqual(['JOB_BOOKED']);

            expect((await patch({ techId: OTHER_TECH })).status).toBe(200);
            expect(sentEvents()).toEqual(['JOB_BOOKED']);
        });

        it('stays quiet when the office switched messages off', async () => {
            seedOpen();
            expect((await patch({ ...BOOKING, techId: TECH, notifyCustomer: false })).status).toBe(200);
            expect(notifyCustomer).not.toHaveBeenCalled();
        });

        it('stays quiet for a visit logged after the fact', async () => {
            seedOpen();
            const past = { scheduledStart: '2020-01-06T08:00:00.000Z', scheduledEnd: '2020-01-06T09:00:00.000Z' };
            expect((await patch({ ...past, techId: TECH })).status).toBe(200);
            expect(notifyCustomer).not.toHaveBeenCalled();
        });
    });

    it('does not text the customer when the move is refused', async () => {
        seed();
        const res = await patch({ scheduledStart: NEW_END, scheduledEnd: NEW_START, notifyCustomer: true });

        expect(res.status).toBe(400);
        expect(notifyCustomer).not.toHaveBeenCalled();
    });

    it('still reschedules when the customer message fails', async () => {
        seed();
        notifyCustomer.mockRejectedValueOnce(new Error('sms down'));
        const res = await patch({ scheduledStart: NEW_START, scheduledEnd: NEW_END, notifyCustomer: true });

        expect(res.status).toBe(200);
        expect(fakePrisma.job.rows[0].scheduledStart.toISOString()).toBe(NEW_START);
    });
});
