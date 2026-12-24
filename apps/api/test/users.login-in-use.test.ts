import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';

const app = buildTestApp();
const COMPANY = 'company_1';
const add = (body: object) =>
    request(app).post('/users').set('Authorization', authHeader({ role: 'ADMIN', companyId: COMPANY })).send({ firstName: 'Sam', role: 'OFFICE', ...body });

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', billingStatus: 'PAID', settings: {} }]);
    fakePrisma.user.seed([
        { id: 'mine', companyId: COMPANY, email: 'mine@example.test', phone: null, role: 'OFFICE', status: 'ACTIVE' },
        { id: 'theirs', companyId: 'company_2', email: 'theirs@example.test', phone: null, role: 'OFFICE', status: 'ACTIVE' },
    ]);
});

describe('adding a person whose login is taken', () => {
    it('names the clash inside the team', async () => {
        const res = await add({ email: 'mine@example.test' });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe('Someone in your team already uses this email address');
    });

    it('points to support otherwise', async () => {
        const res = await add({ email: 'theirs@example.test' });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe("We couldn't save these login details. Check them, or contact Fieldio support.");
        expect(fakePrisma.user.rows).toHaveLength(2);
    });
});
