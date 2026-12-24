import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';
import { invoiceService } from '../src/modules/invoices/invoices.service';
import { jobTemplatesService } from '../src/modules/job-templates/job-templates.service';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/jobs', jobRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const id = (n: number) => `${n}`.repeat(8) + `-${`${n}`.repeat(4)}-4${`${n}`.repeat(3)}-8${`${n}`.repeat(3)}-` + `${n}`.repeat(12);
const [CUSTOMER, PROPERTY, TEMPLATE] = [id(1), id(2), id(3)];
const office = () => authHeader({ role: 'OFFICE', companyId: COMPANY });
const totals = () => fakePrisma.jobLineItem.rows.map((l: any) => l.total);
// 1.5 x 33.33 = 49.995, which prints as 50.00.
const LINE = { name: 'Labour', quantity: 1.5, unitPrice: 33.33, type: 'LABOR' };
const seedJob = (lineItems: object[] = []) =>
    fakePrisma.job.seed([{ id: 'job_1', companyId: COMPANY, customerId: CUSTOMER, techId: 'tech_1', status: 'ON_SITE', lineItems, company: { name: 'M', settings: { billing: { taxNumber: '4123456789', taxRate: 15 } } } }]);

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.company.seed([{ id: COMPANY, invoiceSequence: 0, jobSequence: 0, settings: {} }]);
    fakePrisma.customer.seed([{ id: CUSTOMER, companyId: COMPANY, name: 'Acme' }]);
    fakePrisma.property.seed([{ id: PROPERTY, companyId: COMPANY, customerId: CUSTOMER, addressLine1: '1 Main' }]);
    fakePrisma.jobTemplate.seed([{ id: TEMPLATE, companyId: COMPANY, active: true, name: 'Service', requiredSkills: [], defaultChecklist: [], defaultLineItems: [LINE], estimatedDuration: 60 }]);
});

describe('job lines are stored in whole cents', () => {
    it('when a line is added, repriced, and when the technician changes the quantity', async () => {
        seedJob();
        const added = await request(app).post('/jobs/job_1/line-items').set('Authorization', office()).send(LINE);
        expect(added.status).toBeLessThan(300);
        expect(totals()).toEqual([50]);
        const line = `/jobs/job_1/line-items/${added.body.data.item.id}`;

        await request(app).patch(line).set('Authorization', office()).send({ quantity: 2.5, unitPrice: 0.33 });
        expect(totals()).toEqual([0.83]);

        await request(app).patch(`${line}/quantity`).set('Authorization', authHeader({ role: 'TECHNICIAN', userId: 'tech_1', companyId: COMPANY })).send({ quantity: 1.55 });
        expect(totals()).toEqual([0.51]);
    });

    it('when a job is created with lines', async () => {
        const res = await request(app).post('/jobs').set('Authorization', office())
            .send({ customerId: CUSTOMER, propertyId: PROPERTY, title: 'Service', lineItems: [LINE] });
        expect(res.status).toBe(201);
        expect(totals()).toEqual([50]);
    });

    it('when a job is quick-created from a template', async () => {
        const res = await request(app).post('/jobs/quick').set('Authorization', office())
            .send({ customerName: 'Acme', existingCustomerId: CUSTOMER, existingPropertyId: PROPERTY, title: 'Service', templateId: TEMPLATE });
        expect(res.status).toBe(201);
        expect(totals()).toEqual([50]);
    });

    it('when a template is applied', async () => {
        const job: any = await jobTemplatesService.applyToNewJob(TEMPLATE, COMPANY, { customerId: CUSTOMER, propertyId: PROPERTY });
        expect(job.lineItems.create.map((l: any) => l.total)).toEqual([50]);
    });
});

describe('an invoice adds up to its printed lines', () => {
    const old = { id: 'l', name: 'Labour', quantity: 1.5, unitPrice: 33.33, total: 49.995 };

    it('even when the job still holds unrounded lines', async () => {
        seedJob([{ ...old, id: 'l1' }, { ...old, id: 'l2' }]);
        const invoice = await invoiceService.createFromJob('job_1', COMPANY);
        expect((invoice.items as any[]).map((i) => i.total)).toEqual([50, 50]);
        expect(invoice).toMatchObject({ subtotal: 100, tax: 15, total: 115, balance: 115 });
    });

    it('and an invoice issued before that keeps its figures, with Sage lines that sum to them', async () => {
        fakePrisma.invoice.seed([{
            id: 'inv_old', companyId: COMPANY, jobId: 'x', invoiceNumber: 'INV-00001', status: 'SENT', items: [old, old],
            subtotal: 99.99, tax: 15, total: 114.99, taxRate: 15, taxNumber: '4123456789', createdAt: new Date(), voidedAt: null, exportedAt: null,
        }]);
        const res = await request(buildTestApp()).get('/finance/export/sage/invoices').set('Authorization', office());
        const rows = res.text.split('\n').slice(1).map((r) => r.split(','));
        const sum = (col: number) => Math.round(rows.reduce((s, r) => s + Number(r[col]), 0) * 100) / 100;
        expect([sum(10), sum(13), sum(14)]).toEqual([99.99, 15, 114.99]);
        expect(Number(fakePrisma.invoice.rows[0].subtotal)).toBe(99.99);
    });
});
