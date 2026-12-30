import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { blockWritesWhenReadOnly } from '../src/middleware/readOnly';
import { publicBookingsRouter } from '../src/routes/bookings';
import { companyRouter } from '../src/routes/company';
import { userRouter } from '../src/routes/users';
import { isReadOnly, newTrial, trialEnd, writableCompany } from '../src/modules/plans/plan';

const db = fakePrisma as any;
const CO = 'company_1';
const DAY = 86_400_000;
const past = new Date(Date.now() - DAY);
const future = new Date(Date.now() + DAY);

const app = express();
app.use(express.json());
app.use('/public/bookings', publicBookingsRouter);
app.use(deserializeUser);
app.use(blockWritesWhenReadOnly);
app.use('/company', companyRouter);
app.use('/users', userRouter);
app.all(['/jobs', '/auth/logout', '/finance/export/x', '/authority'], (_req, res) => res.json({ ok: true }));
app.use(errorHandler);

const admin = authHeader({ role: 'ADMIN', companyId: CO });
const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, role: 'ADMIN' | 'TECHNICIAN' = 'ADMIN') =>
    request(app)[method](path).set('Authorization', authHeader({ role, companyId: CO }));
const company = (fields: object) => db.company.seed([{ id: CO, name: 'Mthembu Plumbing', settings: {}, ...fields }]);
const people = (n: number, status = 'ACTIVE') =>
    db.user.seed(Array.from({ length: n }, (_, i) => ({ id: `${status}_${i}`, companyId: CO, role: 'TECHNICIAN', status, email: `${status}${i}@x.test` })));
const add = () => request(app).post('/users').set('Authorization', admin).send({ email: 'new@example.test', password: 'Passw0rdOk', role: 'TECHNICIAN' });

beforeEach(() => db.$reset());

describe('when an account is read-only', () => {
    it.each([
        [{ billingStatus: 'PAID', trialEndsAt: past }, false],
        [{ billingStatus: 'TRIAL', trialEndsAt: future }, false],
        [{ billingStatus: 'TRIAL', trialEndsAt: null }, false],
        [{ billingStatus: 'TRIAL', trialEndsAt: past }, true],
        [{ billingStatus: 'UNPAID', trialEndsAt: null }, true],
        [{}, false],
    ])('%j -> %s', (state, expected) => {
        expect(isReadOnly(state as any)).toBe(expected);
    });

    it('the scheduler filter agrees with the rule', async () => {
        const states = [
            { id: 'paid', billingStatus: 'PAID', trialEndsAt: past },
            { id: 'trial', billingStatus: 'TRIAL', trialEndsAt: future },
            { id: 'lapsed', billingStatus: 'TRIAL', trialEndsAt: past },
            { id: 'unpaid', billingStatus: 'UNPAID', trialEndsAt: null },
        ];
        db.company.seed(states);
        const found = (await db.company.findMany({ where: writableCompany() })).map((c: any) => c.id);
        expect(found).toEqual(states.filter((s) => !isReadOnly(s as any)).map((s) => s.id));
    });

    it('a trial runs to the end of its last day in South Africa', () => {
        expect(trialEnd(30, new Date('2027-01-01T23:30:00Z')).toISOString()).toBe('2027-02-01T21:59:59.000Z');
        expect(newTrial('SOLO')).toMatchObject({ plan: 'SOLO', userLimit: 1, billingStatus: 'TRIAL' });
    });

    it('a new company gets 30 days free', () => {
        vi.useFakeTimers({ now: new Date('2027-01-01T10:00:00Z') });
        try {
            expect(newTrial().trialEndsAt.toISOString()).toBe('2027-01-31T21:59:59.000Z');
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('read-only gate', () => {
    it('lets a lapsed company look but not change anything', async () => {
        company({ billingStatus: 'TRIAL', trialEndsAt: past });
        expect((await call('get', '/jobs')).status).toBe(200);
        for (const method of ['post', 'patch', 'delete'] as const) {
            const res = await call(method, '/jobs', 'TECHNICIAN');
            expect(res.status).toBe(402);
            expect(res.body.code).toBe('READ_ONLY');
        }
        expect((await call('post', '/users')).status).toBe(402);
    });

    it('still allows signing out and taking the books out, and nothing that merely looks like it', async () => {
        company({ billingStatus: 'UNPAID' });
        expect((await call('post', '/auth/logout')).status).toBe(200);
        expect((await call('post', '/finance/export/x')).status).toBe(200);
        expect((await call('post', '/authority')).status).toBe(402);
    });

    it('opens again the moment the company is marked as paid', async () => {
        company({ billingStatus: 'UNPAID' });
        expect((await call('post', '/jobs')).status).toBe(402);
        db.company.rows[0].billingStatus = 'PAID';
        expect((await call('post', '/jobs')).status).toBe(200);
    });

    it('closes the public booking page', async () => {
        company({ billingStatus: 'UNPAID' });
        expect((await request(app).get(`/public/bookings/${CO}/windows`)).status).toBe(409);
        expect((await request(app).post(`/public/bookings/${CO}`).send({ name: 'Sam', description: 'Geyser leak' })).status).toBe(409);
    });

    it('a company cannot change its own plan', async () => {
        company({ billingStatus: 'TRIAL', trialEndsAt: future, userLimit: 5 });
        const res = await call('patch', '/company/me').send({ name: 'New name', billingStatus: 'PAID', userLimit: 99, trialEndsAt: null });
        expect(res.status).toBe(200);
        expect(db.company.rows[0]).toMatchObject({ name: 'New name', billingStatus: 'TRIAL', userLimit: 5, trialEndsAt: future });
    });

    it('tells technicians only whether it is read-only', async () => {
        company({ billingStatus: 'TRIAL', trialEndsAt: past, plan: 'TEAM', userLimit: 5 });
        people(2);
        expect((await call('get', '/company/plan', 'TECHNICIAN')).body.data).toEqual({ readOnly: true });
        expect((await call('get', '/company/plan')).body.data).toMatchObject({ planName: 'Team', userLimit: 5, usersActive: 2, readOnly: true });
    });
});

describe('user limit', () => {
    it('counts invited people, not deactivated ones', async () => {
        company({ billingStatus: 'PAID', plan: 'TEAM', userLimit: 5 });
        people(3);
        people(1, 'INVITED');
        people(4, 'INACTIVE');
        expect((await add()).status).toBe(201);
        const full = await request(app).post('/users').set('Authorization', admin).send({ email: 'sixth@example.test', password: 'Passw0rdOk', role: 'OFFICE' });
        expect(full.status).toBe(409);
        expect(full.body).toMatchObject({ code: 'USER_LIMIT' });
        expect(full.body.message).toContain('Team plan covers 5 people');
    });

    it('also applies to bringing someone back, but never blocks other edits', async () => {
        company({ billingStatus: 'PAID', plan: 'SOLO', userLimit: 1 });
        people(1);
        people(1, 'INACTIVE');
        expect((await call('patch', '/users/INACTIVE_0').send({ status: 'ACTIVE' })).status).toBe(409);
        expect((await call('patch', '/users/ACTIVE_0').send({ firstName: 'Sipho' })).status).toBe(200);
    });

    it('does not limit companies without a plan', async () => {
        company({ billingStatus: 'PAID', userLimit: null });
        people(40);
        expect((await add()).status).toBe(201);
    });
});
