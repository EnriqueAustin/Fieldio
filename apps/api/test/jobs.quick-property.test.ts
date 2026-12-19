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

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';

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
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const office = authHeader({ role: 'OFFICE' });

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.customer.seed([{ id: CUSTOMER_ID, companyId: COMPANY, name: 'Naledi Dube' }]);
    fakePrisma.property.seed([
        { id: 'prop_home', companyId: COMPANY, customerId: CUSTOMER_ID, addressLine1: '12 Jacaranda Street', addressLine2: null, city: 'Soweto', state: 'GP', zip: '1804' },
        // Same address under another company's customer must never be picked.
        { id: 'prop_foreign', companyId: 'company_2', customerId: CUSTOMER_ID, addressLine1: '9 Oak Road', city: 'Randburg', state: 'GP', zip: '2194' },
    ]);
});

const quick = (body: Record<string, unknown>) =>
    request(app)
        .post('/jobs/quick')
        .set('Authorization', office)
        .send({ customerName: 'Naledi Dube', title: 'Blocked drain', existingCustomerId: CUSTOMER_ID, ...body });

describe('POST /jobs/quick for a returning customer', () => {
    it('reuses a typed-in address that matches an existing site, ignoring case and spacing', async () => {
        const res = await quick({ addressLine1: '  12  jacaranda street ', city: 'SOWETO' });
        expect(res.status).toBe(201);
        expect(res.body.data.job.propertyId).toBe('prop_home');
        expect(fakePrisma.property.rows).toHaveLength(2);
    });

    it('creates a new site when the address differs', async () => {
        const res = await quick({ addressLine1: '14 Jacaranda Street', city: 'Soweto' });
        expect(res.status).toBe(201);
        expect(res.body.data.job.propertyId).not.toBe('prop_home');
        expect(fakePrisma.property.rows).toHaveLength(3);
    });

    it('does not merge a different unit at the same street address', async () => {
        const res = await quick({ addressLine1: '12 Jacaranda Street', addressLine2: 'Unit 4', city: 'Soweto' });
        expect(res.status).toBe(201);
        expect(res.body.data.job.propertyId).not.toBe('prop_home');
    });

    it('never reuses another company site', async () => {
        const res = await quick({ addressLine1: '9 Oak Road', city: 'Randburg' });
        expect(res.status).toBe(201);
        expect(res.body.data.job.propertyId).not.toBe('prop_foreign');
    });
});
