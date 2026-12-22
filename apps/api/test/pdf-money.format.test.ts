import { describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fmtMoney } from '../src/modules/invoices/invoice-pdf.service';

describe('fmtMoney', () => {
    it('renders rand as "R 2 093,00" with plain spaces', () => {
        expect(fmtMoney(2093, 'en-ZA', 'ZAR')).toBe('R 2 093,00');
        expect(fmtMoney(12093.5, 'en-ZA', 'ZAR')).toBe('R 12 093,50');
    });
});
