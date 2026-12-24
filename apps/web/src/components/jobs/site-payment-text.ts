import { formatZAR } from "../../lib/utils";

export interface SitePayment {
    id: string;
    /** Null when the technician recorded "paid in full" without an amount. */
    amount: number | null;
    method: "CASH" | "EFT" | "CARD_MACHINE";
    reference: string | null;
    takenAt: string;
    note: string | null;
    takenBy: string;
}

export function sitePaymentText({ amount, method, takenBy }: Pick<SitePayment, "amount" | "method" | "takenBy">): string {
    const money = amount === null ? null : formatZAR(amount);
    const what =
        method === "CASH"
            ? `holds ${money ? `${money} ` : ""}cash`
            : method === "EFT"
            ? `recorded an EFT${money ? ` of ${money}` : ""}`
            : `took ${money ?? "a payment"} by card machine`;
    return `${takenBy} ${what}, not on an invoice yet${amount === null ? ". The amount was not typed in" : ""}`;
}
