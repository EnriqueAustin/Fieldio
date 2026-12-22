import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';

const app = buildTestApp();
const COMPANY = 'company_1';

const seed = (status: string, dueDate = new Date(Date.now() - 10 * 86_400_000)) =>
    fakePrisma.invoice.seed([
        { id: 'inv_1', companyId: COMPANY, invoiceNumber: 'INV-00001', status, balance: 500, total: 500, dueDate },
        { id: 'inv_other', companyId: 'company_2', invoiceNumber: 'INV-00001', status: 'SENT', balance: 500, total: 500, dueDate },
    ]);

beforeEach(() => fakePrisma.$reset());

describe('PATCH /finance/invoices/:id/due-date', () => {
    it('lets the office move the due date, clears OVERDUE and writes an audit entry', async () => {
        seed('OVERDUE');
        const next = new Date(Date.now() + 14 * 86_400_000).toISOString();
        const res = await request(app)
            .patch('/finance/invoices/inv_1/due-date')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({ dueDate: next });

        expect(res.status).toBe(200);
        const row = fakePrisma.invoice.rows.find((r: any) => r.id === 'inv_1');
        expect(new Date(row.dueDate).toISOString()).toBe(next);
        expect(row.status).toBe('SENT');
        expect(fakePrisma.auditLog.rows[0].action).toBe('INVOICE_DUE_DATE_CHANGED');
    });

    it('refuses a paid invoice', async () => {
        seed('PAID');
        const res = await request(app)
            .patch('/finance/invoices/inv_1/due-date')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .send({ dueDate: new Date().toISOString() });
        expect(res.status).toBe(409);
    });

    it("cannot touch another company's invoice or be used by a technician", async () => {
        seed('SENT');
        const other = await request(app)
            .patch('/finance/invoices/inv_other/due-date')
            .set('Authorization', authHeader({ role: 'ADMIN' }))
            .send({ dueDate: new Date().toISOString() });
        expect(other.status).toBe(404);

        const tech = await request(app)
            .patch('/finance/invoices/inv_1/due-date')
            .set('Authorization', authHeader({ role: 'TECHNICIAN' }))
            .send({ dueDate: new Date().toISOString() });
        expect(tech.status).toBe(403);
    });
});
