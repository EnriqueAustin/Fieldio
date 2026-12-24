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
import { jobRouter } from '../src/routes/jobs';
import { forField } from '../src/utils/field-customer';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/jobs', jobRouter);
app.use(errorHandler);

const customer = {
    id: 'cust_1', companyId: 'company_1', name: 'Thabo Dlamini', phone: '+27821112222', email: 't@example.test',
    contactPerson: null, customerType: 'RESIDENTIAL', notes: 'CRM remark', leadValue: 9000, lostReason: 'CRM remark', tags: ['CRM remark'],
};

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.job.seed([{
        id: 'job_1', companyId: 'company_1', techId: 'user_test', vanId: null, customerId: 'cust_1', propertyId: 'prop_1',
        status: 'ASSIGNED', title: 'Geyser callout', customer, lineItems: [], expenses: [], purchaseOrders: [],
        checklist: [], photos: [], signatures: [], createdAt: new Date(),
    }]);
});

const contact = { id: 'cust_1', name: 'Thabo Dlamini', phone: '+27821112222', email: 't@example.test', contactPerson: null, customerType: 'RESIDENTIAL' };

describe('the customer on a job', () => {
    it('is contact details only for a technician and complete for the office', async () => {
        const field = await request(app).get('/jobs/job_1').set('Authorization', authHeader({ role: 'TECHNICIAN' }));
        expect(field.status).toBe(200);
        expect(field.body.data.job.customer).toEqual(contact);
        const office = await request(app).get('/jobs/job_1').set('Authorization', authHeader({ role: 'OFFICE' }));
        expect(office.body.data.job.customer.notes).toBe('CRM remark');
    });

    it('is contact details only in the reply to a status tap', async () => {
        const res = await request(app).patch('/jobs/job_1/status').set('Authorization', authHeader({ role: 'TECHNICIAN' })).send({ status: 'EN_ROUTE' });
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.body)).not.toContain('CRM remark');
    });

    it('is cut down wherever it is nested, keeping dates', () => {
        const at = new Date();
        expect(forField({ rows: [{ customer, at, summaryPdfUrl: 'x' }] })).toEqual({ rows: [{ customer: contact, at }] });
    });
});
