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

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { timeOffRouter } from '../src/routes/time-off';
import { assertNoScheduleConflict } from '../src/modules/scheduling/scheduling.service';

const COMPANY = 'company_1';
const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/time-off', timeOffRouter);
app.use(errorHandler);

beforeEach(() => {
    fakePrisma.reset?.();
    fakePrisma.timeOff.rows = [];
    fakePrisma.job.rows = [];
    fakePrisma.vanMember.rows = [];
    fakePrisma.user.rows = [
        { id: 'tech_1', companyId: COMPANY, role: 'TECHNICIAN', email: 't1@x.co', firstName: 'Sipho' },
        { id: 'tech_far', companyId: 'company_2', role: 'TECHNICIAN', email: 'far@x.co' },
    ];
});

describe('assertNoScheduleConflict with leave', () => {
    const window = { start: new Date('2026-12-01T08:00:00Z'), end: new Date('2026-12-01T10:00:00Z') };

    it('refuses to give work to a tech who is on leave in that window', async () => {
        fakePrisma.timeOff.rows = [
            {
                id: 'to_1',
                companyId: COMPANY,
                userId: 'tech_1',
                start: new Date('2026-11-30T00:00:00Z'),
                end: new Date('2026-12-05T00:00:00Z'),
                reason: 'Annual leave',
            },
        ];
        await expect(
            assertNoScheduleConflict(COMPANY, null, window, { techId: 'tech_1', vanId: null })
        ).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/on leave \(Annual leave\)/) });
    });

    it('allows the same window once the leave is over', async () => {
        fakePrisma.timeOff.rows = [
            {
                id: 'to_1',
                companyId: COMPANY,
                userId: 'tech_1',
                start: new Date('2026-11-20T00:00:00Z'),
                end: new Date('2026-11-25T00:00:00Z'),
            },
        ];
        await expect(
            assertNoScheduleConflict(COMPANY, null, window, { techId: 'tech_1', vanId: null })
        ).resolves.toBeUndefined();
    });
});

describe('/time-off routes', () => {
    const body = { userId: 'tech_1', start: '2026-12-01T00:00:00.000Z', end: '2026-12-03T00:00:00.000Z', reason: 'Sick' };

    it('lets the office book leave', async () => {
        const res = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader({ role: 'OFFICE', companyId: COMPANY, userId: 'office_1' }))
            .send(body);
        expect(res.status).toBe(201);
        expect(fakePrisma.timeOff.rows).toHaveLength(1);
        expect(fakePrisma.timeOff.rows[0]).toMatchObject({ companyId: COMPANY, userId: 'tech_1', createdById: 'office_1' });
    });

    it('refuses technicians, another company’s person, and backwards dates', async () => {
        const tech = await request(app)
            .post('/time-off')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: COMPANY, userId: 'tech_1' }))
            .send(body);
        expect(tech.status).toBe(403);

        const office = authHeader({ role: 'OFFICE', companyId: COMPANY, userId: 'office_1' });
        const foreign = await request(app).post('/time-off').set('Authorization', office).send({ ...body, userId: 'tech_far' });
        expect(foreign.status).toBe(404);

        const backwards = await request(app)
            .post('/time-off')
            .set('Authorization', office)
            .send({ ...body, start: body.end, end: body.start });
        expect(backwards.status).toBe(400);
        expect(fakePrisma.timeOff.rows).toHaveLength(0);
    });

    it('only shows a technician their own leave', async () => {
        fakePrisma.timeOff.rows = [
            { id: 'a', companyId: COMPANY, userId: 'tech_1', start: new Date('2026-12-01'), end: new Date('2026-12-02') },
            { id: 'b', companyId: COMPANY, userId: 'tech_2', start: new Date('2026-12-01'), end: new Date('2026-12-02') },
        ];
        const res = await request(app)
            .get('/time-off?from=2026-11-01T00:00:00Z&to=2027-01-01T00:00:00Z&userId=tech_2')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: COMPANY, userId: 'tech_1' }));
        expect(res.status).toBe(200);
        expect(res.body.data.items.map((i: any) => i.id)).toEqual(['a']);
    });
});
