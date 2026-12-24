import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { AppError } from '../../middleware/error';
import { fromCents, toCents } from '../payments/invoice-money';

export interface DiscountTerms {
    type: 'PERCENT' | 'AMOUNT';
    value: unknown;
    label?: string | null;
}

const hasTwoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

export const discountInputSchema = z
    .object({
        type: z.enum(['PERCENT', 'AMOUNT']),
        value: z
            .number()
            .positive('A discount must be more than zero')
            .max(100_000_000)
            .refine(hasTwoDecimals, 'A discount can have at most two decimals'),
        label: z.string().trim().max(60, 'Keep the discount label under 60 characters').nullish(),
    })
    .refine((d) => d.type !== 'PERCENT' || d.value <= 100, { message: "A discount can't be more than 100%", path: ['value'] });

/** Discount columns as saved on a quote or an invoice. */
export interface DiscountColumns {
    discountType: DiscountTerms['type'] | null;
    discountValue: number | null;
    discountLabel: string | null;
    discountAmount: number;
}

type SavedDiscount = { discountType?: string | null; discountValue?: unknown; discountLabel?: string | null; discountAmount?: unknown };

export const savedTerms = (row: SavedDiscount): DiscountTerms | null =>
    row.discountType
        ? { type: row.discountType as DiscountTerms['type'], value: row.discountValue, label: row.discountLabel }
        : null;

/**
 * What a discount takes off a subtotal, in rand. It stops at the subtotal: lines can be
 * removed on site after the office set a rand amount, and nobody may be billed less than nothing.
 */
export const discountOn = (subtotal: number, terms: DiscountTerms | null | undefined): number => {
    if (!terms) return 0;
    const cents = toCents(subtotal);
    const off = terms.type === 'PERCENT' ? Math.round((cents * toCents(terms.value)) / 10_000) : toCents(terms.value);
    return fromCents(Math.max(0, Math.min(cents, off)));
};

/** Takes the discount off a subtotal. `subtotal` in the result is what VAT is charged on. */
export const applyDiscount = (gross: number, terms: DiscountTerms | null | undefined): DiscountColumns & { subtotal: number } => {
    const discountAmount = discountOn(gross, terms);
    return {
        subtotal: fromCents(toCents(gross) - toCents(discountAmount)),
        discountType: terms?.type ?? null,
        discountValue: terms ? Number(terms.value) : null,
        discountLabel: terms?.label || null,
        discountAmount,
    };
};

export const assertDiscountFits = (gross: number, terms: DiscountTerms | null | undefined) => {
    if (terms?.type === 'AMOUNT' && toCents(terms.value) > toCents(gross)) {
        throw new AppError(
            `The discount of ${Number(terms.value).toFixed(2)} is more than the subtotal of ${gross.toFixed(2)}`,
            StatusCodes.BAD_REQUEST,
        );
    }
};

/** Shares a document discount over its line totals; the results add up to the discounted subtotal exactly. */
export const netLineTotals = (totals: number[], terms: DiscountTerms | null | undefined): number[] => {
    const gross = totals.reduce((s, t) => s + toCents(t), 0);
    const off = toCents(discountOn(fromCents(gross), terms));
    if (off === 0) return totals;
    let running = 0;
    let taken = 0;
    return totals.map((t) => {
        running += toCents(t);
        const share = Math.round((off * running) / gross) - taken;
        taken += share;
        return fromCents(toCents(t) - share);
    });
};

/** "Discount: Loyalty (10%)", the same words on every document. */
export const discountText = (row: SavedDiscount): string => {
    const label = row.discountLabel ? `: ${row.discountLabel}` : '';
    return `Discount${label}${row.discountType === 'PERCENT' ? ` (${Number(row.discountValue)}%)` : ''}`;
};

/** The subtotal before the discount, for documents that show both. */
export const grossSubtotal = (row: SavedDiscount & { subtotal?: unknown }): number =>
    fromCents(toCents(row.subtotal) + toCents(row.discountAmount));

/** The discount as a line of its own, for documents whose lines must add up to the subtotal. */
export const discountLine = (row: SavedDiscount) => {
    const off = -Number(row.discountAmount ?? 0);
    return off < 0 ? { name: discountText(row), description: null, quantity: 1, unitPrice: off, total: off } : null;
};
