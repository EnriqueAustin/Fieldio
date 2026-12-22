export const CUSTOMER_TYPES = [
    { value: "RESIDENTIAL", label: "Residential" },
    { value: "COMMERCIAL", label: "Commercial" },
    { value: "BODY_CORPORATE", label: "Body corporate" },
] as const;

export type CustomerType = (typeof CUSTOMER_TYPES)[number]["value"];

export const customerTypeLabel = (value: string | null | undefined) =>
    CUSTOMER_TYPES.find((t) => t.value === value)?.label ?? "Residential";

/** "" means "use the company default"; otherwise whole days 0–365. */
export function parsePaymentTerms(raw: string | undefined): number | null {
    const trimmed = (raw ?? "").trim();
    return trimmed === "" ? null : Number(trimmed);
}

export const paymentTermsError = (raw: string | undefined): string | null => {
    const trimmed = (raw ?? "").trim();
    if (trimmed === "") return null;
    return /^\d{1,3}$/.test(trimmed) && Number(trimmed) <= 365 ? null : "Enter whole days from 0 to 365, or leave empty";
};
