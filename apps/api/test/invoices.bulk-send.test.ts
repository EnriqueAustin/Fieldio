import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(), notifyStaffEstimateDecision: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { notificationService } from '../src/services/notifications/notification.service';

const app = buildTestApp();
const COMPANY = 'company_1';

const invoice = (id: string, status: string, companyId = COMPANY) => ({
    id, companyId, jobId: `job_${id}`, invoiceNumber: `INV-${id}`, status, total: 115, balance: 115,
    job: { customerId: 'cust_1', customer: { id: 'cust_1', name: 'Acme' } },
});

beforeEach(() => {
    fakePrisma.$reset();
    vi.mocked(notificationService.notifyCustomer).mockReset();
    vi.mocked(notificationService.notifyCustomer).mockResolvedValue({ channels: ['EMAIL'] });
    fakePrisma.invoice.seed([
        invoice('d1', 'DRAFT'),
        invoice('d2', 'DRAFT'),
        invoice('s1', 'SENT'),
        invoice('v1', 'VOID'),
        invoice('x1', 'DRAFT', 'other_company'),
    ]);
});

const status = (id: string) => fakePrisma.invoice.rows.find((r: any) => r.id === id).status;

describe('POST /finance/invoices/bulk-send', () => {
    it('reports an issued invoice that reached no one instead of calling it sent', async () => {
        vi.mocked(notificationService.notifyCustomer).mockResolvedValue({ channels: [], skipped: 'no_contact' });
        const res = await request(app)
            .post('/finance/invoices/bulk-send')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({ ids: ['d1'] });

        expect(res.status).toBe(200);
        const [result] = res.body.data.results;
        expect(result.issued).toBe(true);
        expect(result.error).toMatch(/no email address or mobile number/);
    });

    it('issues and sends each selected draft, with honest per-invoice results', async () => {
        const res = await request(app)
            .post('/finance/invoices/bulk-send')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({ ids: ['d1', 'd2', 's1', 'v1', 'x1', 'missing'] });

        expect(res.status).toBe(200);
        const { results, issued, failed } = res.body.data;
        expect(issued).toBe(2);
        expect(failed).toBe(4);
        expect(results.find((r: any) => r.id === 'd1')).toMatchObject({ issued: true });
        expect(results.find((r: any) => r.id === 'd1').error).toBeUndefined();
        expect(results.find((r: any) => r.id === 's1').error).toMatch(/draft/i);
        expect(results.find((r: any) => r.id === 'v1').issued).toBe(false);
        expect(results.find((r: any) => r.id === 'x1').error).toBe('Invoice not found');
        expect(status('d1')).toBe('SENT');
        expect(status('d2')).toBe('SENT');
        expect(status('x1')).toBe('DRAFT');
        expect(notificationService.notifyCustomer).toHaveBeenCalledTimes(2);
    });

    it('reports an invoice as issued with an error when the notification throws', async () => {
        vi.mocked(notificationService.notifyCustomer).mockRejectedValueOnce(new Error('SMS provider down'));
        const res = await request(app)
            .post('/finance/invoices/bulk-send')
            .set('Authorization', authHeader({ role: 'ADMIN' }))
            .send({ ids: ['d1'] });

        expect(res.status).toBe(200);
        expect(res.body.data.results[0]).toMatchObject({ id: 'd1', issued: true });
        expect(res.body.data.results[0].error).toMatch(/could not be notified: SMS provider down/);
        expect(status('d1')).toBe('SENT');
    });

    it('refuses a draft whose job still has unpriced technician lines', async () => {
        const row = fakePrisma.invoice.rows.find((r: any) => r.id === 'd1');
        row.items = [{ id: 'li_a', name: 'Tap washer' }, { id: 'li_b', name: 'Extra pipe' }, { id: 'li_c', name: 'Labour' }];
        fakePrisma.auditLog.seed([
            { id: 'a1', companyId: COMPANY, entityType: 'JOB', entityId: 'job_d1', action: 'LINE_ITEM_NEEDS_PRICING', metadata: { lineItemId: 'li_a' } },
            { id: 'a2', companyId: COMPANY, entityType: 'JOB', entityId: 'job_d1', action: 'LINE_ITEM_NEEDS_PRICING', metadata: { lineItemId: 'li_b' } },
            { id: 'a3', companyId: COMPANY, entityType: 'JOB', entityId: 'job_d1', action: 'LINE_ITEM_PRICED', metadata: { lineItemId: 'li_b' } },
        ]);
        const res = await request(app)
            .post('/finance/invoices/bulk-send')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({ ids: ['d1', 'd2'] });

        expect(res.body.data.results[0]).toMatchObject({ id: 'd1', issued: false, error: '1 line still needs a price' });
        expect(status('d1')).toBe('DRAFT');
        expect(status('d2')).toBe('SENT');
    });

    it('caps a batch at 50', async () => {
        const res = await request(app)
            .post('/finance/invoices/bulk-send')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({ ids: Array.from({ length: 51 }, (_, i) => `id_${i}`) });
        expect(res.status).toBe(400);
    });

    it('is ADMIN/OFFICE only and validates the body', async () => {
        const dispatcher = await request(app)
            .post('/finance/invoices/bulk-send')
            .set('Authorization', authHeader({ role: 'DISPATCHER' }))
            .send({ ids: ['d1'] });
        expect(dispatcher.status).toBe(403);

        const empty = await request(app)
            .post('/finance/invoices/bulk-send')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({ ids: [] });
        expect(empty.status).toBe(400);
        expect(status('d1')).toBe('DRAFT');
    });
});

describe('POST /finance/jobs/:id/invoice — unpriced lines', () => {
    it('refuses to invoice a job with a technician line the office has not priced', async () => {
        const company = { id: COMPANY, name: 'Acme Co', settings: {} };
        fakePrisma.company.seed([{ ...company, invoiceSequence: 0 }]);
        fakePrisma.job.seed([{
            id: 'job_u', companyId: COMPANY, customerId: 'cust_1', status: 'COMPLETED', company, invoice: null,
            customer: { id: 'cust_1', name: 'Acme' },
            lineItems: [{ id: 'li_u', name: 'Mystery part', quantity: 1, unitPrice: 0, total: 0, type: 'MATERIAL' }],
        }]);
        fakePrisma.auditLog.seed([
            { id: 'a1', companyId: COMPANY, entityType: 'JOB', entityId: 'job_u', action: 'LINE_ITEM_NEEDS_PRICING', metadata: { lineItemId: 'li_u' } },
        ]);

        const res = await request(app).post('/finance/jobs/job_u/invoice').set('Authorization', authHeader({ role: 'OFFICE' }));

        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/1 line still needs a price/);
        expect(fakePrisma.invoice.rows.some((r: any) => r.jobId === 'job_u')).toBe(false);
    });
});
