// Previews only: the server works out the saved amounts (apps/api modules/discounts/discount.ts) and this mirrors it.
export type DiscountType = "PERCENT" | "AMOUNT";

export interface DiscountTerms {
    type: DiscountType;
    value: number | string;
    label?: string | null;
}

/** Discount columns on a quote or an invoice. Their `subtotal` is already net of the discount. */
export interface DiscountColumns {
    discountType?: DiscountType | null;
    discountValue?: number | string | null;
    discountLabel?: string | null;
    discountAmount?: number | string | null;
}

export interface DiscountDraft {
    type: DiscountType;
    value: string;
    label: string;
}

export const NO_DISCOUNT: DiscountDraft = { type: "PERCENT", value: "", label: "" };

const cents = (n: unknown) => Math.round(Number(n ?? 0) * 100);

export const linesSubtotal = (totals: (number | string)[]) => totals.reduce<number>((sum, t) => sum + cents(t), 0) / 100;

export function discountOn(subtotal: number, terms: DiscountTerms | null | undefined): number {
    if (!terms) return 0;
    const off = terms.type === "PERCENT" ? Math.round((cents(subtotal) * cents(terms.value)) / 10_000) : cents(terms.value);
    return Math.max(0, Math.min(cents(subtotal), off)) / 100;
}

export const afterDiscount = (subtotal: number, terms: DiscountTerms | null | undefined) =>
    (cents(subtotal) - cents(discountOn(subtotal, terms))) / 100;

export const grossSubtotal = (row: DiscountColumns & { subtotal?: number | string | null }) =>
    (cents(row.subtotal) + cents(row.discountAmount)) / 100;

export const discountText = (row: DiscountColumns) =>
    `Discount${row.discountLabel ? `: ${row.discountLabel}` : ""}${row.discountType === "PERCENT" ? ` (${Number(row.discountValue)}%)` : ""}`;

export const termsText = (terms: DiscountTerms) =>
    discountText({ discountType: terms.type, discountValue: terms.value, discountLabel: terms.label });

export const toDraft = (terms: DiscountTerms | null | undefined): DiscountDraft =>
    terms ? { type: terms.type, value: String(Number(terms.value)), label: terms.label ?? "" } : NO_DISCOUNT;

/** What to save, or null when no discount was filled in. */
export function fromDraft(draft: DiscountDraft): { type: DiscountType; value: number; label: string | null } | null {
    const value = Number(draft.value);
    if (!draft.value.trim() || value === 0) return null;
    return { type: draft.type, value, label: draft.label.trim() || null };
}

export function draftError(draft: DiscountDraft, subtotal: number): string | null {
    const terms = fromDraft(draft);
    if (!terms) return null;
    if (!Number.isFinite(terms.value) || terms.value < 0) return "Enter a discount above zero";
    if (Math.abs(terms.value * 100 - Math.round(terms.value * 100)) > 1e-6) return "Use at most two decimals";
    if (terms.type === "PERCENT" && terms.value > 100) return "A discount can't be more than 100%";
    if (terms.type === "AMOUNT" && cents(terms.value) > cents(subtotal)) return "The discount is more than the subtotal";
    return null;
}
