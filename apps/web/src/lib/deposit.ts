// Previews only: the server works out the saved amount (apps/api modules/deposits/deposit-terms.ts) and this mirrors it.
import type { DiscountType } from "./discount";

export interface DepositTerms {
    type: DiscountType;
    value: number;
}

export interface DepositDraft {
    type: DiscountType;
    value: string;
}

export interface DepositPayment {
    id: string;
    amount: number;
    refunded: number;
    method: string;
    reference: string | null;
    paidAt: string;
    invoiceId: string | null;
}

export interface QuoteDeposit {
    percent: number | null;
    amount: number;
    paid: number;
    due: number;
    payable: boolean;
    toRefund: number;
    payments: DepositPayment[];
}

export const NO_DEPOSIT: DepositDraft = { type: "PERCENT", value: "" };

const cents = (n: number) => Math.round(n * 100);

export function depositOn(total: number, terms: DepositTerms | null): number {
    if (!terms) return 0;
    return terms.type === "PERCENT" ? Math.round((cents(total) * cents(terms.value)) / 10_000) / 100 : terms.value;
}

export const toDepositDraft = (deposit: { percent: number | null; amount: number } | null | undefined): DepositDraft =>
    !deposit || deposit.amount === 0
        ? NO_DEPOSIT
        : deposit.percent != null
        ? { type: "PERCENT", value: String(deposit.percent) }
        : { type: "AMOUNT", value: String(deposit.amount) };

/** What to save, or null when no deposit was filled in. */
export function fromDepositDraft(draft: DepositDraft): DepositTerms | null {
    const value = Number(draft.value);
    return !draft.value.trim() || value === 0 ? null : { type: draft.type, value };
}

export function depositDraftError(draft: DepositDraft, total: number): string | null {
    const terms = fromDepositDraft(draft);
    if (!terms) return null;
    if (!Number.isFinite(terms.value) || terms.value < 0) return "Enter a deposit above zero";
    if (Math.abs(terms.value * 100 - Math.round(terms.value * 100)) > 1e-6) return "Use at most two decimals";
    if (terms.type === "PERCENT" && terms.value > 100) return "A deposit can't be more than 100%";
    if (terms.type === "AMOUNT" && cents(terms.value) > cents(total)) return "The deposit is more than the quote total";
    return null;
}

export type DepositState = "TO_REFUND" | "PAID" | "PART_PAID" | "NOT_PAID" | "CLOSED";

export function depositState(deposit: QuoteDeposit): DepositState {
    if (deposit.toRefund > 0) return "TO_REFUND";
    if (deposit.paid > 0 && deposit.due <= 0) return "PAID";
    if (!deposit.payable) return deposit.paid > 0 ? "PART_PAID" : "CLOSED";
    return deposit.paid > 0 ? "PART_PAID" : "NOT_PAID";
}
