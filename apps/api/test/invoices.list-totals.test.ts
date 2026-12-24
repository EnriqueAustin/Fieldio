import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';
import { invoiceService } from '../src/modules/invoices/invoices.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const office = authHeader({ role: 'OFFICE', companyId: COMPANY });
const list = async (query = '') => (await request(app).get(`/finance/invoices${query}`).set('Authorization', office)).body.data;
const inv = (id: string, status: string, total: number, balance: number, over: object = {}) => ({
    id, companyId: COMPANY, jobId: `job_${id}`, status, total, balance, customerName: 'Acme', ...over,
});

beforeEach(() => fakePrisma.$reset());

describe('invoice list totals', () => {
    beforeEach(() =>
        fakePrisma.invoice.seed([
            inv('d1', 'DRAFT', 1000, 1000),
            inv('d2', 'DRAFT', 500.5, 500.5),
            inv('s', 'SENT', 300, 300),
            inv('p', 'PARTIAL', 200, 50),
            inv('paid', 'PAID', 100, 0),
            inv('v', 'VOID', 900, 0),
            inv('x', 'SENT', 7777, 7777, { companyId: 'other' }),
        ]),
    );

    it('keeps drafts out of billed and outstanding, as their own figure', async () => {
        expect((await list()).totals).toEqual({ billed: 600, outstanding: 350, drafts: 1500.5 });
    });

    it('covers every matching invoice, not just the page shown', async () => {
        expect((await list('?limit=1&page=2')).totals).toEqual({ billed: 600, outstanding: 350, drafts: 1500.5 });
    });

    it('follows the status filter', async () => {
        expect((await list('?status=DRAFT')).totals).toEqual({ billed: 0, outstanding: 0, drafts: 1500.5 });
        expect((await list('?status=PARTIAL')).totals).toEqual({ billed: 200, outstanding: 50, drafts: 0 });
    });
});

describe('generating invoices twice at once', () => {
    const generateWith = async (error: Error) => {
        const spy = vi.spyOn(fakePrisma, '$transaction').mockRejectedValueOnce(error);
        const res = await invoiceService.bulkGenerateFromJobs(['job_1'], COMPANY);
        spy.mockRestore();
        return res.results[0].error;
    };

    it('says the job is already invoiced when the other click won', async () => {
        const clash = Object.assign(new Error('Invalid `tx.invoice.create()` invocation'), { code: 'P2002', meta: { target: ['jobId'] } });
        expect(await generateWith(clash)).toBe('Job already invoiced');
    });

    it('never passes database text to the office', async () => {
        expect(await generateWith(new Error('Invalid `prisma.job.findFirst()` invocation'))).toBe('Could not create invoice');
    });
});
