import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { invoicePdfService, resolveSupplierAddress } from '../src/modules/invoices/invoice-pdf.service';

const COMPANY = 'company_1';

beforeEach(() => fakePrisma.$reset());

describe('tax invoice supplier address', () => {
    it("uses the invoice's own branch address", async () => {
        const address = await resolveSupplierAddress({ companyId: COMPANY, branch: { address: '12 Long St', city: 'Cape Town' } });
        expect(address).toBe('12 Long St, Cape Town');
    });

    it("falls back to the company's first active branch with an address", async () => {
        fakePrisma.branch.seed([
            { id: 'b_blank', companyId: COMPANY, active: true, address: null, city: null },
            { id: 'b_hq', companyId: COMPANY, active: true, address: '5 Main Rd', city: 'Claremont' },
            { id: 'b_other', companyId: 'other', active: true, address: 'Elsewhere', city: 'X' },
        ]);
        expect(await resolveSupplierAddress({ companyId: COMPANY, branch: null })).toBe('5 Main Rd, Claremont');
        expect(await resolveSupplierAddress({ companyId: 'nobody', branch: null })).toBeNull();
    });

    it('uses the company address setting when the invoice has no branch', async () => {
        const settings = { contact: { address: ' 9 Voortrekker Rd, Bellville ' } };
        expect(await resolveSupplierAddress({ companyId: COMPANY, branch: null }, settings)).toBe('9 Voortrekker Rd, Bellville');
        expect(await resolveSupplierAddress({ companyId: COMPANY, branch: { address: '12 Long St', city: 'Cape Town' } }, settings)).toBe('12 Long St, Cape Town');
    });

    it('renders the PDF with the supplier address present', async () => {
        fakePrisma.branch.seed([{ id: 'b_hq', companyId: COMPANY, active: true, address: '5 Main Rd', city: 'Claremont' }]);
        fakePrisma.invoice.seed([{
            id: 'inv_1', companyId: COMPANY, invoiceNumber: 'INV-00001', status: 'SENT', items: [], subtotal: 100, tax: 15,
            total: 115, balance: 115, taxRate: 15, taxNumber: '4123456789', supplierCompanyRegistration: '2019/123456/07',
            createdAt: new Date('2026-12-05'), company: { name: 'Mthembu Plumbing', settings: {} }, branch: null, payments: [],
        }]);
        const { buffer } = await invoicePdfService.renderById('inv_1', COMPANY);
        expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
    });
});
