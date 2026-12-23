import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

// Replace the real database with the shared in-memory fake before any router
// (and its service layer) is imported.
import { vi } from 'vitest';
vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';

const app = buildTestApp();
const COMPANY = 'company_1';
const TECH = 'user_test'; // matches authHeader default userId

// Seed a completed, assigned job with embedded relations. The fake Prisma returns
// rows as-is (includes are not modelled), so createFromJob reads lineItems/company
// from the embedded shape. No provider keys are set, so sends go to the dev stub.
function seedJob(overrides: Record<string, any> = {}) {
    fakePrisma.job.seed([
        {
            id: 'job_1',
            companyId: COMPANY,
            techId: TECH,
            vanId: null,
            customerId: 'cust_1',
            projectId: null,
            status: 'COMPLETED',
            lineItems: [
                { id: 'li_1', name: 'Labor', quantity: 2, unitPrice: 150, total: 300, type: 'LABOR' },
                { id: 'li_2', name: 'Pipe', quantity: 1, unitPrice: 40, total: 40, type: 'MATERIAL' },
            ],
            // VAT-registered supplier so 15% VAT applies to the totals below.
            company: { id: COMPANY, name: 'Acme Co', settings: { billing: { taxNumber: '4123456789' } } },
            customer: { id: 'cust_1', name: 'Acme', email: 'jane@acme.test', phone: '+27821234567' },
            invoice: null,
            ...overrides,
        },
    ]);
}

beforeEach(() => {
    fakePrisma.$reset();
    seedJob();
    // The atomic invoice-number counter lives on the company row.
    fakePrisma.company.seed([{ id: COMPANY, name: 'Acme Co', invoiceSequence: 0, settings: { billing: { taxNumber: '4123456789' } } }]);
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Acme', email: 'jane@acme.test', phone: '+27821234567' }]);
});

describe('POST /finance/jobs/:jobId/field-invoice', () => {
    it('lets an assigned TECHNICIAN invoice the job and send a pay link', async () => {
        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.data.sent).toBe(true);
        expect(res.body.data.alreadyInvoiced).toBe(false);
        // A masked "sent to" indicator is surfaced, never the raw contact.
        expect(res.body.data.sentTo).toBe('j***@acme.test');

        // The invoice was actually created for the job.
        const inv = await fakePrisma.invoice.findFirst({ where: { jobId: 'job_1' } });
        expect(inv).toBeTruthy();
        expect(inv.status).toBe('SENT');
    });

    it('texts the pay link to a customer with no email and says so', async () => {
        fakePrisma.customer.rows.splice(0);
        fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Khumalo', email: null, phone: '+27821230404' }]);
        fakePrisma.job.rows.splice(0);
        seedJob({ customer: { id: 'cust_1', name: 'Khumalo', email: null, phone: '+27821230404' } });

        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.data.sent).toBe(true);
        expect(res.body.data.channels).toEqual(['SMS']);
        expect(res.body.data.sentTo).toBe('•••0404');
    });

    it('does not claim a send when the customer has no email or mobile', async () => {
        fakePrisma.customer.rows.splice(0);
        fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Body Corp', email: null, phone: '0315550303' }]);
        fakePrisma.job.rows.splice(0);
        seedJob({ customer: { id: 'cust_1', name: 'Body Corp', email: null, phone: '0315550303' } });

        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.data.sent).toBe(false);
        expect(res.body.data.sentTo).toBeNull();
        expect(res.body.data.notSentReason).toMatch(/no email address or mobile number/);
    });

    it('says the provider failed, not that contacts are missing, when sending errors', async () => {
        const { emailService } = await import('../src/services/notifications/email.service');
        const { smsService } = await import('../src/services/notifications/sms.service');
        const e = vi.spyOn(emailService, 'sendInvoice').mockResolvedValue({ ok: false } as any);
        const t = vi.spyOn(smsService, 'sendInvoice').mockResolvedValue({ ok: false } as any);

        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});
        e.mockRestore();
        t.mockRestore();

        expect(res.body.data.sent).toBe(false);
        expect(res.body.data.notSentReason).toMatch(/provider did not accept/);
    });

    it('explains a STOP opt-out when SMS was the only channel', async () => {
        fakePrisma.customer.rows.splice(0);
        fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Khumalo', email: null, phone: '+27821230404', messagingOptOutAt: new Date() }]);
        fakePrisma.job.rows.splice(0);
        seedJob({ customer: { id: 'cust_1', name: 'Khumalo', email: null, phone: '+27821230404' } });

        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});
        expect(res.body.data.sent).toBe(false);
        expect(res.body.data.notSentReason).toMatch(/opted out/);
    });

    it('does not send the customer a voided invoice', async () => {
        const voided = { id: 'inv_void', companyId: COMPANY, jobId: 'job_1', status: 'VOID', total: 391, balance: 0, deletedAt: null };
        fakePrisma.invoice.seed([voided]);
        fakePrisma.job.rows.splice(0);
        seedJob({ invoice: voided });

        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});
        expect(res.status).toBe(409);
        expect(res.body.message ?? res.body.error?.message).toMatch(/voided/);
    });

    it('returns NO amounts to a TECHNICIAN', async () => {
        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.data).not.toHaveProperty('invoice');

        // Belt-and-braces: no monetary fields anywhere in the serialized body.
        const body = JSON.stringify(res.body);
        expect(body).not.toMatch(/"total"/);
        expect(body).not.toMatch(/subtotal/i);
        expect(body).not.toMatch(/balance/i);
        expect(body).not.toMatch(/unitPrice/i);
    });

    it('returns the invoice (with amounts) to OFFICE', async () => {
        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({});

        expect(res.status).toBe(200);
        expect(res.body.data.invoice).toBeTruthy();
        // 300 + 40 = 340 subtotal, +15% VAT = 391 total.
        expect(res.body.data.invoice.total).toBe(391);
    });

    it('rejects a TECHNICIAN who is not assigned to the job', async () => {
        fakePrisma.$reset();
        seedJob({ techId: 'someone_else' });

        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});

        expect(res.status).toBe(403);
        expect(res.body.message).toMatch(/assigned/i);
    });

    it('is idempotent: a second call resends the link instead of duplicating', async () => {
        const first = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});
        expect(first.status).toBe(200);
        expect(first.body.data.alreadyInvoiced).toBe(false);

        const second = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .send({});
        expect(second.status).toBe(200);
        expect(second.body.data.alreadyInvoiced).toBe(true);

        // Still exactly one invoice for the job.
        const invoices = await fakePrisma.invoice.findMany({ where: { jobId: 'job_1' } });
        expect(invoices).toHaveLength(1);
    });

    it('404s for a job in another company', async () => {
        const res = await request(app)
            .post('/finance/jobs/job_1/field-invoice')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH, companyId: 'other_co' }))
            .send({});

        expect(res.status).toBe(404);
    });

    it('requires authentication', async () => {
        const res = await request(app).post('/finance/jobs/job_1/field-invoice').send({});
        expect(res.status).toBe(401);
    });
});
