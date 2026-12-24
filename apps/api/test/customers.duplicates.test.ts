import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), customer: { findMany: vi.fn() } }));
vi.mock('@fieldio/database', () => ({ prisma: db }));

import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { customerRouter } from '../src/routes/customers';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/customers', customerRouter);
app.use(errorHandler);

const check = (body: object, role = 'OFFICE') =>
    request(app).post('/customers/duplicates').set('Authorization', authHeader({ role } as any)).send(body);

beforeEach(() => {
    vi.clearAllMocks();
    db.$queryRaw.mockResolvedValue([]);
    db.customer.findMany.mockResolvedValue([]);
});

describe('POST /customers/duplicates', () => {
    it('looks for the phone, email and name inside the company only', async () => {
        db.$queryRaw.mockResolvedValue([{ id: 'c1' }]);
        db.customer.findMany.mockResolvedValue([{ id: 'c1', name: 'Thandi', phone: '0821234567', email: null, status: 'ACTIVE' }]);
        const res = await check({ name: 'Thandi', email: 'T@example.test', phone: '+27 82 123 4567' });
        expect(res.status).toBe(200);
        expect(res.body.data.customers).toHaveLength(1);
        expect(db.customer.findMany.mock.calls[0][0].where).toEqual({
            companyId: 'company_1',
            deletedAt: null,
            OR: [
                { id: { in: ['c1'] } },
                { email: { equals: 'T@example.test', mode: 'insensitive' } },
                { name: { equals: 'Thandi', mode: 'insensitive' } },
            ],
        });
    });

    it('does not match on part of a phone number, or on nothing', async () => {
        expect((await check({ phone: '082123' })).body.data.customers).toEqual([]);
        expect((await check({})).body.data.customers).toEqual([]);
        expect(db.$queryRaw).not.toHaveBeenCalled();
        expect(db.customer.findMany).not.toHaveBeenCalled();
    });

    it('is not for technicians', async () => {
        expect((await check({ name: 'Thandi' }, 'TECHNICIAN')).status).toBe(403);
    });
});
