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
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';
import { notificationService } from '../src/services/notifications/notification.service';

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
const TECH = '99999999-9999-4999-8999-999999999999';
const CREW = '88888888-8888-4888-8888-888888888888';
const VAN = '77777777-7777-4777-8777-777777777777';
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';

const asOffice = () => authHeader({ role: 'OFFICE', userId: 'office_1', companyId: COMPANY });
const notifyUser = vi.mocked(notificationService.notifyUser);
const notifyCustomer = vi.mocked(notificationService.notifyCustomer);

const seedJob = (overrides: Record<string, unknown> = {}) => {
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.job.seed([
        {
            id: 'job_1', companyId: COMPANY, techId: TECH, vanId: null, status: 'ASSIGNED',
            title: 'Burst geyser', customerId: CUSTOMER_ID,
            scheduledStart: new Date('2026-12-20T07:00:00.000Z'),
            ...overrides,
        },
    ]);
};

const cancel = (body: Record<string, unknown>) =>
    request(app).post('/jobs/job_1/cancel').set('Authorization', asOffice()).send(body);

beforeEach(() => {
    fakePrisma.$reset();
    vi.clearAllMocks();
});

describe('POST /jobs/:id/cancel notifies the people affected', () => {
    it('tells the assigned tech and the customer by default', async () => {
        seedJob();
        const res = await cancel({ reason: 'Customer rebooked' });

        expect(res.status).toBe(200);
        expect(notifyUser).toHaveBeenCalledTimes(1);
        const [userId, companyId, type, title, message, push] = notifyUser.mock.calls[0];
        expect([userId, companyId, type, title]).toEqual([TECH, COMPANY, 'ALERT', 'Job cancelled']);
        expect(message).toContain('Burst geyser');
        expect(push).toEqual({ jobId: 'job_1', url: '/home' });

        expect(notifyCustomer).toHaveBeenCalledTimes(1);
        const [customerId, cCompany, cType, payload] = notifyCustomer.mock.calls[0];
        expect([customerId, cCompany, cType]).toEqual([CUSTOMER_ID, COMPANY, 'JOB_CANCELED']);
        expect(payload).toMatchObject({ jobTitle: 'Burst geyser' });
        expect(payload.when).toEqual(expect.any(String));
    });

    it('tells every van crew member once, including a lead tech who is also on the van', async () => {
        seedJob({ vanId: VAN });
        fakePrisma.van.seed([{ id: VAN, companyId: COMPANY }]);
        fakePrisma.vanMember.seed([
            { id: 'vm_1', vanId: VAN, userId: TECH },
            { id: 'vm_2', vanId: VAN, userId: CREW },
        ]);
        await cancel({ reason: 'Duplicate booking' });

        expect(notifyUser.mock.calls.map((c) => c[0]).sort()).toEqual([CREW, TECH].sort());
    });

    it('cancels silently for the customer when notifyCustomer is false, but still tells the tech', async () => {
        seedJob();
        const res = await cancel({ reason: 'Entered by mistake', notifyCustomer: false });

        expect(res.status).toBe(200);
        expect(notifyCustomer).not.toHaveBeenCalled();
        expect(notifyUser).toHaveBeenCalledTimes(1);
        const audit = fakePrisma.auditLog.rows.find((r: any) => r.action === 'JOB_CANCELED');
        expect(audit.metadata).toMatchObject({ notifyCustomer: false });
    });

    it('rejects a non-boolean notifyCustomer', async () => {
        seedJob();
        const res = await cancel({ reason: 'Customer rebooked', notifyCustomer: 'no' });
        expect(res.status).toBe(400);
        expect(fakePrisma.job.rows[0].status).toBe('ASSIGNED');
    });

    it('messages nobody when cancelling a completed job that was never invoiced', async () => {
        seedJob({ status: 'COMPLETED' });
        const res = await cancel({ reason: 'Warranty callout, no charge' });

        expect(res.status).toBe(200);
        expect(notifyUser).not.toHaveBeenCalled();
        expect(notifyCustomer).not.toHaveBeenCalled();
    });

    it('still cancels when sending the notifications fails', async () => {
        seedJob();
        notifyUser.mockRejectedValueOnce(new Error('push down'));
        const res = await cancel({ reason: 'Customer rebooked' });

        expect(res.status).toBe(200);
        expect(fakePrisma.job.rows[0].status).toBe('CANCELED');
    });
});

describe('PATCH /jobs/:id refuses address fields instead of dropping them', () => {
    it('is a 400 pointing at the property, and changes nothing', async () => {
        seedJob();
        const res = await request(app)
            .patch('/jobs/job_1')
            .set('Authorization', asOffice())
            .send({ title: 'New title', addressLine1: '1 Main Rd', city: 'Durban' });

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/property/i);
        expect(res.body.message).toContain('addressLine1');
        expect(fakePrisma.job.rows[0].title).toBe('Burst geyser');
    });

    it('still accepts an ordinary edit', async () => {
        seedJob();
        const res = await request(app)
            .patch('/jobs/job_1')
            .set('Authorization', asOffice())
            .send({ title: 'New title' });

        expect(res.status).toBe(200);
        expect(fakePrisma.job.rows[0].title).toBe('New title');
    });
});
