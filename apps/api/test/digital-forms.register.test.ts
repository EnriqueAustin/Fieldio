import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

const db = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    company: { findUnique: vi.fn(), findFirst: vi.fn() },
    digitalFormTemplate: { findMany: vi.fn() },
    digitalFormSubmission: { findMany: vi.fn(), count: vi.fn() },
}));
vi.mock('@fieldio/database', () => ({ prisma: db }));

import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { digitalFormsRouter } from '../src/routes/digitalForms';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/digital-forms', digitalFormsRouter);
app.use(errorHandler);

const get = (path = '', role = 'OFFICE', companyId = 'company_1') =>
    request(app).get(`/digital-forms/certificates${path}`).set('Authorization', authHeader({ role, companyId } as any));
const where = () => db.digitalFormSubmission.findMany.mock.calls[0][0].where;

const schema = {
    requiresCoc: true,
    fields: [
        { key: 'number', label: 'Certificate number', type: 'text', role: 'certificateNumber' },
        { key: 'result', label: 'Result', type: 'text' },
    ],
};
const row = {
    id: 'sub_1',
    data: { number: 'COC-7', result: 'private answer', __meta: { sentAt: '2026-12-02T08:00:00.000Z', sentTo: { email: 't@example.test' } } },
    createdAt: new Date('2026-12-01T08:00:00Z'),
    voidedAt: null, voidReason: null, replacesId: 'sub_0',
    template: { name: 'Plumbing CoC', schema },
    user: { firstName: 'Sipho', lastName: 'M', email: 's@example.test' },
    customer: null,
    job: {
        id: 'job_1', number: 4, title: 'Geyser', deletedAt: null,
        customer: { id: 'cust_1', name: 'Thandi' },
        property: { addressLine1: '12 Oak Ave', addressLine2: null, city: 'Howick', zip: '3290' },
    },
};

beforeEach(() => {
    vi.clearAllMocks();
    db.$queryRaw.mockResolvedValue([]);
    db.company.findUnique.mockResolvedValue({ settings: {} });
    db.company.findFirst.mockResolvedValue({ settings: {} });
    db.digitalFormTemplate.findMany.mockResolvedValue([{ schema }]);
    db.digitalFormSubmission.findMany.mockResolvedValue([row]);
    db.digitalFormSubmission.count.mockResolvedValue(51);
});

describe('the certificate register', () => {
    it('lists what the screen shows and none of the answers', async () => {
        const res = await get();
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ total: 51, page: 1, totalPages: 3 });
        expect(res.body.data.items).toEqual([{
            id: 'sub_1', number: 'COC-7', type: 'Plumbing CoC', technician: 'Sipho M',
            customer: { id: 'cust_1', name: 'Thandi' }, address: '12 Oak Ave, Howick, 3290',
            job: { id: 'job_1', number: 4, title: 'Geyser' }, issuedAt: '2026-12-01T08:00:00.000Z',
            status: 'VALID', voidReason: null, isCorrection: true, sentAt: '2026-12-02T08:00:00.000Z',
        }]);
        expect(JSON.stringify(res.body)).not.toMatch(/private answer|example\.test/);
    });

    it('keeps the name and number the certificate was issued with after a template edit', async () => {
        const template = { id: 't', name: 'Old name', description: null, schema, updatedAt: null };
        db.digitalFormSubmission.findMany.mockResolvedValue([
            { ...row, voidedAt: new Date(), voidReason: 'Wrong size', data: { ...row.data, __meta: { template } }, template: { name: 'New name', schema: { fields: [] } } },
        ]);
        const [item] = (await get()).body.data.items;
        expect(item).toMatchObject({ type: 'Old name', number: 'COC-7', status: 'VOID', voidReason: 'Wrong size', sentAt: null });
    });

    it('is only for the owner and the office, and only their company', async () => {
        for (const role of ['TECHNICIAN', 'DISPATCHER', 'CSR', 'SALES', 'ACCOUNTANT']) {
            expect((await get('', role)).status).toBe(403);
            expect((await get('/filters', role)).status).toBe(403);
        }
        expect(db.digitalFormSubmission.findMany).not.toHaveBeenCalled();
        expect((await get('?q=COC-7', 'ADMIN', 'company_2')).status).toBe(200);
        expect(where().companyId).toBe('company_2');
        expect(db.digitalFormSubmission.count.mock.calls[0][0].where).toEqual(where());
        expect(db.digitalFormTemplate.findMany.mock.calls[0][0].where).toEqual({ companyId: 'company_2' });
        expect(db.$queryRaw.mock.calls[0]).toContain('company_2');
        db.digitalFormSubmission.findMany.mockClear();
        await get('/filters', 'OFFICE', 'company_2');
        expect(where().companyId).toBe('company_2');
    });

    it('applies every filter, with whole days in the company timezone', async () => {
        await get('?type=tpl_1&technicianId=tech_1&customer=thandi&address=oak%20howick&from=2026-12-01&to=2026-12-01&status=VOID&page=2&limit=10');
        const and = where().AND;
        expect(and).toContainEqual({ templateId: 'tpl_1' });
        expect(and).toContainEqual({ userId: 'tech_1' });
        expect(and).toContainEqual({ voidedAt: { not: null } });
        expect(and).toContainEqual({ createdAt: { gte: new Date('2026-11-30T22:00:00.000Z'), lte: new Date('2026-12-01T21:59:59.999Z') } });
        expect(JSON.stringify(and)).toContain('thandi');
        expect(and.find((c: any) => c.AND)?.AND).toHaveLength(2);
        expect(db.digitalFormSubmission.findMany.mock.calls[0][0]).toMatchObject({ skip: 10, take: 10 });
    });

    it('refuses a bad date, status or page size', async () => {
        for (const bad of ['?from=2026-13-40', '?status=LOST', '?limit=5000', '?page=0']) expect((await get(bad)).status).toBe(400);
    });

    it('offers each type and technician once', async () => {
        const user = { id: 'tech_1', firstName: 'Sipho', lastName: 'M', email: null };
        db.digitalFormSubmission.findMany.mockResolvedValue([
            { template: { id: 'b', name: 'Plumbing' }, user }, { template: { id: 'a', name: 'Electrical' }, user },
        ]);
        expect((await get('/filters')).body.data).toEqual({
            types: [{ id: 'a', name: 'Electrical' }, { id: 'b', name: 'Plumbing' }],
            technicians: [{ id: 'tech_1', name: 'Sipho M' }],
        });
    });
});
