export type RateInputs = {
    ownerPay: number;
    wages: number;
    vans: number;
    overheads: number;
    people: number;
    hoursPerDay: number;
    daysPerWeek: number;
    weeksOff: number;
    margin: number;
    travelMinutes: number;
    includedMinutes: number;
};

export type RateResult = {
    hours: number;
    breakEven: number;
    rate: number;
    callOut: number;
    split: { label: string; amount: number }[];
};

export const VAT = 0.15;

// The tolerance stops float noise pushing an exact R600 up to R605.
const upTo = (n: number, step: number) => Math.ceil(n / step - 1e-9) * step;

// "35 000", "R35,000" and "35.000" are thousands; "5,5" and "5.5" are decimals.
export function parseAmount(text: string): number {
    const cleaned = text
        .replace(/[^\d.,]/g, "")
        .replace(/[.,](?=\d{3}(?:\D|$))/g, "")
        .replace(",", ".");
    const n = Number.parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
}

export const rand = (n: number) =>
    `R${Math.round(n + 1e-6)
        .toString()
        .replace(/\B(?=(\d{3})+$)/g, "\u00a0")}`;

export function calculateRate(i: RateInputs): RateResult | null {
    const hours = i.people * i.hoursPerDay * i.daysPerWeek * (52 - i.weeksOff);
    const costs = (i.ownerPay + i.wages + i.vans + i.overheads) * 12;
    if (hours <= 0 || costs <= 0 || i.margin >= 100) return null;

    const breakEven = costs / hours;
    const exact = breakEven / (1 - i.margin / 100);
    const rate = upTo(exact, 5);
    const perHour = (monthly: number) => Math.round((monthly * 12) / hours);
    const costSplit = [
        { label: "Your pay", amount: perHour(i.ownerPay) },
        { label: "Other wages", amount: perHour(i.wages) },
        { label: "Vans and fuel", amount: perHour(i.vans) },
        { label: "Other running costs", amount: perHour(i.overheads) },
    ].filter((s) => s.amount > 0);
    const profit = rate - costSplit.reduce((sum, s) => sum + s.amount, 0);

    return {
        hours: Math.round(hours),
        breakEven: Math.ceil(breakEven - 1e-9),
        rate,
        callOut: upTo((exact * (i.travelMinutes + i.includedMinutes)) / 60, 10),
        split: [...costSplit, { label: "Profit, with rounding", amount: Math.max(0, profit) }],
    };
}
