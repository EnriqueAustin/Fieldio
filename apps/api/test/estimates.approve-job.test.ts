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
import { notificationService } from '../src/services/notifications/notification.service';
import { buildTestApp, authHeader } from './helpers/app';
import { estimateService } from '../src/modules/estimates/estimates.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const FUTURE = new Date('2099-01-01T00:00:00.000Z');
const sig = { signerName: 'Kabelo Nkosi', signatureUrl: 'data:image/png;base64,AAAA' };
const items = [
    { name: 'Geyser replacement', quantity: 1, unitPrice: 8000, total: 8000, type: 'MATERIAL' },
    { name: 'Labour', quantity: 2, unitPrice: 600, total: 1200, type: 'LABOR' },
];

beforeEach(() => {
    fakePrisma.$reset();
    vi.mocked(notificationService.notifyUser).mockReset();
    fakePrisma.user.seed([{ id: 'u_office', companyId: COMPANY, status: 'ACTIVE', role: 'OFFICE' }]);
    fakePrisma.customer.seed([
        { id: 'cust_1', companyId: COMPANY, name: 'Kabelo Nkosi' },
        { id: 'cust_multi', companyId: COMPANY, name: 'Two Sites' },
    ]);
    fakePrisma.property.seed([
        { id: 'prop_1', companyId: COMPANY, customerId: 'cust_1', addressLine1: '1 Main Rd' },
        { id: 'prop_m1', companyId: COMPANY, customerId: 'cust_multi', addressLine1: 'A' },
        { id: 'prop_m2', companyId: COMPANY, customerId: 'cust_multi', addressLine1: 'B' },
    ]);
    fakePrisma.customerPortalToken.seed([
        { id: 'tok', token: 'portal-token', customerId: 'cust_1', companyId: COMPANY, expiresAt: FUTURE },
    ]);
    fakePrisma.estimate.seed([
        { id: 'est_1', companyId: COMPANY, customerId: 'cust_1', status: 'SENT', total: 10580, items, jobId: null },
        { id: 'est_multi', companyId: COMPANY, customerId: 'cust_multi', status: 'SENT', total: 100, items, jobId: null },
        { id: 'est_field', companyId: COMPANY, customerId: 'cust_1', status: 'SENT', total: 100, items: items.map((i) => ({ ...i, sourceJobId: 'job_existing' })), jobId: null },
    ]);
});

const estimate = (id: string) => fakePrisma.estimate.rows.find((e: any) => e.id === id);

describe('quote approval creates the job', () => {
    it('portal approval creates one REQUESTED job with the quote lines, linked to the quote', async () => {
        const res = await request(app).post('/public/portal/portal-token/estimates/est_1/approve').send(sig);

        expect(res.status).toBe(200);
        expect(fakePrisma.job.rows).toHaveLength(1);
        const job = fakePrisma.job.rows[0];
        expect(job).toMatchObject({ companyId: COMPANY, customerId: 'cust_1', propertyId: 'prop_1', status: 'REQUESTED' });
        expect(estimate('est_1')).toMatchObject({ status: 'APPROVED', jobId: job.id });
        expect(fakePrisma.jobLineItem.rows.map((l: any) => l.name)).toEqual(['Geyser replacement', 'Labour']);
    });

    it('is idempotent: a second run keeps the existing job', async () => {
        await request(app).post('/public/portal/portal-token/estimates/est_1/approve').send(sig);
        const again = await estimateService.createJobOnApproval('est_1', COMPANY);

        expect(again.created).toBe(false);
        expect(again.jobId).toBe(estimate('est_1').jobId);
        expect(fakePrisma.job.rows).toHaveLength(1);
        expect(fakePrisma.jobLineItem.rows).toHaveLength(2);
    });

    it('office approval creates the job too', async () => {
        const res = await request(app)
            .post('/finance/estimates/est_1/approve')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send(sig);

        expect(res.status).toBe(200);
        expect(res.body.data.estimate.jobId).toBe(fakePrisma.job.rows[0].id);
        expect(fakePrisma.job.rows).toHaveLength(1);
    });

    it('keeps the approval but leaves a multi-site customer for the office to convert', async () => {
        const res = await request(app)
            .post('/finance/estimates/est_multi/approve')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send(sig);

        expect(res.status).toBe(200);
        expect(estimate('est_multi')).toMatchObject({ status: 'APPROVED', jobId: null });
        expect(fakePrisma.job.rows).toHaveLength(0);
    });

    it('never spawns a second job for a field quote raised on an existing job, and tells the office', async () => {
        const res = await request(app).post('/public/portal/portal-token/estimates/est_field/approve').send(sig);

        expect(res.status).toBe(200);
        expect(fakePrisma.job.rows).toHaveLength(0);
        expect(estimate('est_field')).toMatchObject({ status: 'APPROVED', jobId: null });
        expect(notificationService.notifyUser).toHaveBeenCalledWith(
            'u_office', COMPANY, 'ALERT', 'Quote approved — no job created', expect.stringMatching(/create the job manually/), { url: '/estimates/est_field' }
        );
    });

    it('tells the office when a portal approval for a multi-site customer needs a manual job', async () => {
        fakePrisma.customerPortalToken.seed([
            { id: 'tok_m', token: 'portal-multi', customerId: 'cust_multi', companyId: COMPANY, expiresAt: FUTURE },
        ]);
        const res = await request(app).post('/public/portal/portal-multi/estimates/est_multi/approve').send(sig);

        expect(res.status).toBe(200);
        expect(fakePrisma.job.rows).toHaveLength(0);
        expect(notificationService.notifyUser).toHaveBeenCalledTimes(1);
    });

    it('does not touch another company\'s quote', async () => {
        const result = await estimateService.createJobOnApproval('est_1', 'other_company');
        expect(result).toEqual({ jobId: null, created: false });
        expect(fakePrisma.job.rows).toHaveLength(0);
    });
});
