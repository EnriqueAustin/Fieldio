import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    customer: { findMany: vi.fn(), count: vi.fn() },
    invoice: { findMany: vi.fn() },
    job: { groupBy: vi.fn(), findMany: vi.fn() },
    vanMember: { findMany: vi.fn() },
}));
vi.mock('@fieldio/database', () => ({ prisma: db }));

import { phoneSearchDigits, findCustomerIdsByPhone } from '../src/modules/customers/phone-search';
import { customerService } from '../src/modules/customers/customers.service';
import { searchService } from '../src/modules/search/search.service';

beforeEach(() => {
    vi.clearAllMocks();
    db.$queryRaw.mockResolvedValue([]);
    db.customer.findMany.mockResolvedValue([]);
    db.customer.count.mockResolvedValue(0);
    db.invoice.findMany.mockResolvedValue([]);
    db.job.groupBy.mockResolvedValue([]);
    db.job.findMany.mockResolvedValue([]);
});

describe('phoneSearchDigits', () => {
    it.each([
        ['0836751241', '836751241'],
        ['083 675 1241', '836751241'],
        ['+27 83 675 1241', '836751241'],
        ['27836751241', '836751241'],
        ['(083) 675-1241', '836751241'],
        ['083675', '83675'],
    ])('normalises %s', (input, expected) => {
        expect(phoneSearchDigits(input)).toBe(expected);
    });

    it('ignores terms that are not phone-like or too short', () => {
        expect(phoneSearchDigits('Thandi')).toBeNull();
        expect(phoneSearchDigits('Unit 12 83675')).toBeNull();
        expect(phoneSearchDigits('08367')).toBeNull();
        expect(phoneSearchDigits('')).toBeNull();
    });
});

describe('findCustomerIdsByPhone', () => {
    it('scopes the raw query to the company and parameterises the digits', async () => {
        db.$queryRaw.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);
        const ids = await findCustomerIdsByPhone('co_1', "0836751241'; DROP TABLE x;--");
        expect(ids).toEqual([]);
        expect(db.$queryRaw).not.toHaveBeenCalled();

        const found = await findCustomerIdsByPhone('co_1', '0836751241');
        expect(found).toEqual(['c1', 'c2']);
        const [strings, ...values] = db.$queryRaw.mock.calls[0];
        expect(values).toContain('co_1');
        expect(values).toContain('836751241');
        expect(strings.join('?')).not.toContain('836751241');
        expect(strings.join('?')).toContain('"companyId"');
    });

    it('skips the query for a name search', async () => {
        await findCustomerIdsByPhone('co_1', 'Mthembu');
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });
});

describe('customer list search', () => {
    it('matches a locally formatted number against a stored +27 phone', async () => {
        db.$queryRaw.mockResolvedValue([{ id: 'cust_1' }]);
        await customerService.findAll('co_1', 1, 20, '0836751241');
        const where = db.customer.findMany.mock.calls[0][0].where;
        expect(where.companyId).toBe('co_1');
        expect(where.OR).toContainEqual({ id: { in: ['cust_1'] } });
    });

    it('leaves the OR clause alone when nothing matches by phone', async () => {
        await customerService.findAll('co_1', 1, 20, 'plumb');
        const where = db.customer.findMany.mock.calls[0][0].where;
        expect(where.OR).toHaveLength(3);
    });
});

describe('global search', () => {
    it('includes phone-normalised customers, still company-scoped', async () => {
        db.$queryRaw.mockResolvedValue([{ id: 'cust_9' }]);
        await searchService.globalSearch('co_1', '+27 83 675 1241', { role: 'OFFICE' });
        const where = db.customer.findMany.mock.calls[0][0].where;
        expect(where.companyId).toBe('co_1');
        expect(where.OR).toContainEqual({ id: { in: ['cust_9'] } });
    });
});
