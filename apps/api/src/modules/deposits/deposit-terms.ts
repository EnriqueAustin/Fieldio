import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { AppError } from '../../middleware/error';
import { fromCents, toCents } from '../payments/invoice-money';

export interface DepositTerms {
    type: 'PERCENT' | 'AMOUNT';
    value: number;
}

const hasTwoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

export const depositInputSchema = z
    .object({
        type: z.enum(['PERCENT', 'AMOUNT']),
        value: z
            .number()
            .positive('A deposit must be more than zero')
            .max(100_000_000)
            .refine(hasTwoDecimals, 'A deposit can have at most two decimals'),
    })
    .refine((d) => d.type !== 'PERCENT' || d.value <= 100, { message: "A deposit can't be more than 100%", path: ['value'] });

export interface DepositColumns {
    depositRequired: boolean;
    depositPercent: number | null;
    depositAmount: number | null;
}

type SavedDeposit = { depositRequired?: boolean | null; depositPercent?: unknown; depositAmount?: unknown };

export const savedDepositTerms = (row: SavedDeposit): DepositTerms | null => {
    if (!row.depositRequired) return null;
    return row.depositPercent != null
        ? { type: 'PERCENT', value: Number(row.depositPercent) }
        : { type: 'AMOUNT', value: Number(row.depositAmount ?? 0) };
};

/** The deposit is a share of what the customer pays: the total after discount, including VAT. */
export const depositColumns = (total: number, terms: DepositTerms | null | undefined): DepositColumns => {
    if (!terms) return { depositRequired: false, depositPercent: null, depositAmount: null };
    const totalCents = toCents(total);
    const cents = terms.type === 'PERCENT' ? Math.round((totalCents * toCents(terms.value)) / 10_000) : toCents(terms.value);
    if (cents > totalCents) {
        throw new AppError(
            `The deposit of ${fromCents(cents).toFixed(2)} is more than the quote total of ${fromCents(totalCents).toFixed(2)}`,
            StatusCodes.BAD_REQUEST,
        );
    }
    return {
        depositRequired: true,
        depositPercent: terms.type === 'PERCENT' ? terms.value : null,
        depositAmount: fromCents(cents),
    };
};
