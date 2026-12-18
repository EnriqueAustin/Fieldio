import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

const db = vi.hoisted(() => {
    const model = () => ({ findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) });
    return {
        customer: model(),
        property: model(),
        job: model(),
        estimate: model(),
        invoice: model(),
        customerNote: model(),
        smsThread: model(),
        digitalFormSubmission: model(),
    };
});
vi.mock('@fieldio/database', () => ({ prisma: db }));

vi.mock('../src/services/photo-urls', () => ({
    signPhotoList: async (p: any[]) => p.map((x) => ({ ...x, url: `${x.url}?sig=1` })),
}));

import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { customerRouter } from '../src/routes/customers';

const app: Express = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/customers', customerRouter);
app.use(errorHandler);

beforeEach(() => {
    vi.clearAllMocks();
    for (const m of Object.values(db)) m.findMany.mockResolvedValue([]);
    db.customer.findFirst.mockResolvedValue({ id: 'cust_1', companyId: 'company_1', name: 'Sipho' });
});

describe('GET /customers/:id/export', () => {
    it('returns a JSON download of everything held, scoped to the company', async () => {
        db.job.findMany.mockResolvedValue([
            { id: 'job_1', lineItems: [{ name: 'Geyser' }], photos: [{ url: 'https://files.test/a.jpg' }] },
        ]);
        db.invoice.findMany.mockResolvedValue([{ id: 'inv_1', payments: [{ id: 'pay_1', amount: 100 }] }]);

        const res = await request(app).get('/customers/cust_1/export').set('Authorization', authHeader({ role: 'OFFICE' }));

        expect(res.status).toBe(200);
        expect(res.headers['content-disposition']).toContain('attachment');
        const body = JSON.parse(res.text);
        expect(body.customer.name).toBe('Sipho');
        expect(body.jobs).toHaveLength(1);
        expect(body.invoices[0].payments).toEqual([{ id: 'pay_1', amount: 100 }]);
        expect(body.photoUrls).toEqual(['https://files.test/a.jpg?sig=1']);
        expect(db.customer.findFirst).toHaveBeenCalledWith({ where: { id: 'cust_1', companyId: 'company_1' } });
        expect(db.job.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'company_1', customerId: 'cust_1' });
    });

    it('whitelists fields and strips cost, margin and internal data', async () => {
        db.customer.findFirst.mockResolvedValue({ id: 'cust_1', name: 'Sipho', notes: 'difficult client', leadValue: 9, lostReason: 'x' });
        db.estimate.findMany.mockResolvedValue([{ id: 'e1', items: [{ name: 'Pipe', unitPrice: 10, quantity: 1, total: 10, unitCost: 4, margin: 0.6 }] }]);
        const res = await request(app).get('/customers/cust_1/export').set('Authorization', authHeader({ role: 'OFFICE' }));
        expect(res.text).not.toMatch(/unitCost|margin|difficult client|leadValue|lostReason|publicToken/);
        expect(JSON.parse(res.text).estimates[0].items[0]).toMatchObject({ name: 'Pipe', unitPrice: 10 });
        const select = db.job.findMany.mock.calls[0][0].select;
        expect(select.lineItems.select).not.toHaveProperty('unitCost');
        expect(select).not.toHaveProperty('timeline');
    });

    it('404s when the customer belongs to another company', async () => {
        db.customer.findFirst.mockResolvedValue(null);
        const res = await request(app).get('/customers/other/export').set('Authorization', authHeader({ role: 'OFFICE' }));
        expect(res.status).toBe(404);
    });

    it('is forbidden for roles outside ADMIN/OFFICE', async () => {
        for (const role of ['DISPATCHER', 'CSR', 'ACCOUNTANT', 'TECHNICIAN']) {
            const res = await request(app).get('/customers/cust_1/export').set('Authorization', authHeader({ role }));
            expect(res.status).toBe(403);
        }
    });
});
