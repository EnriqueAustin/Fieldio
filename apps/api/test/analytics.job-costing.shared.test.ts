import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { computeJobCosting } from '../src/modules/analytics/job-costing';
import { computeJobCosting as jobPageCosting } from '../src/modules/jobs/jobs.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const as = (role: 'ADMIN' | 'OFFICE' | 'ACCOUNTANT') => authHeader({ role, companyId: COMPANY });

// J1 from the QA run: R9 990 ex VAT, six materials selling at R7 910 that cost R5 375.
const j1LineItems = [
    { type: 'MATERIAL', quantity: 1, total: 7910, unitCost: 5375 },
    { type: 'LABOR', quantity: 1, total: 2080, unitCost: null },
];
const j1Expenses = [{ amount: 44.2 }];

beforeEach(() => {
    fakePrisma.$reset();
});

describe('computeJobCosting (shared)', () => {
    it('J1 before hours: 45.8% margin, materials at cost not sell price', () => {
        const c = computeJobCosting({ lineItems: j1LineItems, expenses: j1Expenses, timeEntries: [] });
        expect(c.totalRevenue).toBe(9990);
        expect(c.materialsCost).toBe(5375);
        expect(c.totalCost).toBe(5419.2);
        expect(c.margin).toBe(4570.8);
        expect(c.marginPct).toBe(45.8);
    });

    it('J1 after the office corrects the hours: labour lowers the margin', () => {
        const c = computeJobCosting({
            lineItems: j1LineItems,
            expenses: j1Expenses,
            timeEntries: [{ seconds: 3 * 3600 + 46 * 60, hourlyCost: 180 }],
        });
        expect(c.labourHours).toBe(3.77);
        expect(c.labourCost).toBe(678);
        expect(c.marginPct).toBe(39);
    });

    it('takes credit notes off what was billed', () => {
        const c = computeJobCosting({ lineItems: j1LineItems, expenses: j1Expenses, timeEntries: [], credited: 990 });
        expect(c).toMatchObject({ totalRevenue: 9000, credited: 990, totalCost: 5419.2, margin: 3580.8, marginPct: 39.8 });
    });

    it('is the exact function the job page uses', () => {
        expect(jobPageCosting).toBe(computeJobCosting);
    });
});

const seedJ1 = () => {
    fakePrisma.job.seed([
        {
            id: 'j1',
            companyId: COMPANY,
            title: 'Geyser',
            status: 'COMPLETED',
            actualStart: new Date('2026-12-15T08:00:00Z'),
            actualEnd: new Date('2026-12-15T08:15:00Z'),
            customer: { name: 'Naidoo' },
            invoice: { status: 'PAID' },
            lineItems: j1LineItems,
            expenses: j1Expenses,
            tech: null,
            van: { name: 'Bakkie 1' },
        },
    ]);
    fakePrisma.timeEntry.seed([
        {
            id: 't1',
            companyId: COMPANY,
            jobId: 'j1',
            userId: 'u1',
            startTime: new Date('2026-12-15T08:00:00Z'),
            endTime: new Date('2026-12-15T11:46:00Z'),
            duration: 13560,
            user: { hourlyCost: 180 },
        },
    ]);
};

describe('GET /analytics/job-costing uses the shared calculation', () => {
    it('reports material cost and corrected labour, not a 100% margin', async () => {
        seedJ1();
        const res = await request(app)
            .get('/analytics/job-costing')
            .query({ from: '2026-12-01', to: '2026-12-31' })
            .set('Authorization', as('ADMIN'));

        expect(res.status).toBe(200);
        const [job] = res.body.data.report.jobs;
        expect(job.costs.material).toBe(5375);
        expect(job.costs.labour).toBe(678);
        expect(job.durationHours).toBe(3.77);
        expect(job.margin).toBe(39);
        expect(job.tech).toBe('Bakkie 1');
        expect(res.body.data.report.summary.avgMargin).toBe(39);
    });
});

describe('credit notes in job profit', () => {
    it('lowers the report and the Sage export alike, for applied notes of this company only', async () => {
        seedJ1();
        const note = (id: string, over: object) => ({ id, companyId: COMPANY, status: 'APPLIED', subtotal: 990, invoice: { jobId: 'j1' }, ...over });
        fakePrisma.creditNote.seed([note('applied', {}), note('issued', { status: 'ISSUED' }), note('other', { companyId: 'company_2' })]);
        const res = await request(app).get('/analytics/job-costing').query({ from: '2026-12-01', to: '2026-12-31' }).set('Authorization', as('ADMIN'));
        const [job] = res.body.data.report.jobs;
        expect(job.invoiceTotal).toBe(9000);
        expect(job.profit).toBe(2902.8);

        const csv = await request(app).get('/finance/export/sage/job-costing').set('Authorization', as('OFFICE'));
        expect(csv.text).toContain('9000.00');
        expect(csv.text).toContain('2902.80');
    });
});

describe('GET /analytics/period-summary', () => {
    const seedMoney = () => {
        const now = new Date();
        fakePrisma.payment.seed([
            { id: 'p1', companyId: COMPANY, invoiceId: 'i1', amount: 3000, status: 'SUCCEEDED', createdAt: now },
            { id: 'p2', companyId: COMPANY, invoiceId: 'i1', amount: 500, status: 'FAILED', createdAt: now },
        ]);
        fakePrisma.invoice.seed([
            { id: 'i1', companyId: COMPANY, status: 'PARTIAL', subtotal: 1000, tax: 150, total: 1150, balance: 150, dueDate: new Date('2020-01-01'), createdAt: now },
            { id: 'i2', companyId: COMPANY, status: 'DRAFT', subtotal: 500, tax: 75, total: 575, balance: 575, createdAt: now },
        ]);
    };

    it('gives finance roles cash, billed, owed, jobs and the shared margin', async () => {
        seedMoney();
        fakePrisma.job.seed([
            {
                id: 'j1', companyId: COMPANY, title: 'Geyser', status: 'COMPLETED', actualEnd: new Date(),
                customer: { name: 'N' }, invoice: { status: 'PAID' }, lineItems: j1LineItems, expenses: j1Expenses, tech: null,
            },
        ]);
        const res = await request(app).get('/analytics/period-summary').set('Authorization', as('ADMIN'));

        expect(res.status).toBe(200);
        const s = res.body.data.summary;
        expect(s.cashCollected).toBe(3000);
        expect(s.invoiced).toMatchObject({ count: 1, exVat: 1000, vat: 150, total: 1150 });
        expect(s.outstanding).toMatchObject({ amount: 150, overdueCount: 1, overdueAmount: 150 });
        expect(s.jobsCompleted).toBe(1);
        expect(s.margin.marginPct).toBe(45.8);
    });

    it('never returns margin or cost to the office role', async () => {
        seedMoney();
        const res = await request(app).get('/analytics/period-summary').set('Authorization', as('OFFICE'));

        expect(res.status).toBe(200);
        expect(res.body.data.summary.margin).toBeNull();
        expect(res.body.data.summary.cashCollected).toBe(3000);
    });
});

describe('Sage exports', () => {
    it('job-costing CSV uses cost price and the corrected hours, matching the report', async () => {
        seedJ1();
        const res = await request(app).get('/finance/export/sage/job-costing').set('Authorization', as('OFFICE'));

        expect(res.status).toBe(200);
        const [header, row] = res.text.trim().split('\n');
        const cols = header.split(',');
        const cells = row.split(',');
        const at = (name: string) => cells[cols.indexOf(name)];
        expect(at('MaterialsCost')).toBe('5375.00');
        expect(at('LabourCost')).toBe('678.00');
        expect(at('Margin')).toBe('3892.80');
        expect(at('MarginPercent')).toBe('39.0');
    });

    it('receipts keep the bank reference the office typed', async () => {
        fakePrisma.payment.seed([
            {
                id: 'p1', companyId: COMPANY, invoiceId: 'i1', amount: 500, method: 'EFT', status: 'SUCCEEDED',
                createdAt: new Date('2026-12-19T10:00:00Z'), updatedAt: new Date('2026-12-19T10:00:00Z'),
                metadata: { reference: 'FNB Zanele K 19Dec' },
                invoice: { invoiceNumber: 'INV-00001', customerName: 'Khumalo' },
            },
        ]);
        const res = await request(app).get('/finance/export/sage/payments').set('Authorization', as('OFFICE'));

        expect(res.status).toBe(200);
        expect(res.text).toContain('"FNB Zanele K 19Dec"');
    });
});
