/** Mirrors the API: a draft can still follow its job, until money or a credit on it stops it being refreshed. */
export function linesLocked(invoice: { status: string; total: string | number; balance?: string | number } | null | undefined): boolean {
    if (!invoice || invoice.status === "VOID") return false;
    return invoice.status !== "DRAFT" || Number(invoice.balance ?? invoice.total) < Number(invoice.total);
}
