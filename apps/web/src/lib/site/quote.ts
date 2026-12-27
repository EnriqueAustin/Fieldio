import { VAT, parseAmount } from "./rate";

export type QuoteLine = { id: number; description: string; qty: string; price: string };

export type QuoteDraft = {
    business: string;
    phone: string;
    email: string;
    vatRegistered: boolean;
    vatNumber: string;
    customer: string;
    address: string;
    number: string;
    date: string;
    validDays: string;
    lines: QuoteLine[];
    deposit: string;
    notes: string;
};

export type Quote = {
    business: string;
    contact: string[];
    customer: string;
    address: string;
    number: string;
    date: string;
    validUntil: string;
    lines: { id: number; description: string; qty: string; price: string; total: string }[];
    totals: { label: string; amount: string }[];
    total: string;
    totalCents: number;
    deposit: { label: string; amount: string } | null;
    notes: string;
};

export const EMPTY_LINE: QuoteLine = { id: 1, description: "", qty: "1", price: "" };

export const EMPTY_DRAFT: QuoteDraft = {
    business: "",
    phone: "",
    email: "",
    vatRegistered: false,
    vatNumber: "",
    customer: "",
    address: "",
    number: "Q-001",
    date: "",
    validDays: "14",
    lines: [EMPTY_LINE],
    deposit: "",
    notes: "",
};

const signed = (text: string) => (/^\s*R?\s*[-\u2212]/i.test(text) ? -1 : 1) * parseAmount(text);

export function money(cents: number): string {
    const [whole, dec] = (Math.abs(cents) / 100).toFixed(2).split(".");
    return `${cents < 0 ? "-" : ""}R${whole.replace(/\B(?=(\d{3})+$)/g, "\u00a0")}.${dec}`;
}

export function isoDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Built from local parts: parsing "2026-12-24" directly gives UTC midnight, which can be the wrong day.
function longDate(iso: string, addDays = 0): string {
    const [y, m, d] = iso.split("-").map(Number);
    if (!y || !m || !d) return "";
    return new Date(y, m - 1, d + addDays).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

export const nextNumber = (n: string) => n.replace(/\d+(?=\D*$)/, (digits) => String(Number(digits) + 1).padStart(digits.length, "0"));

export function buildQuote(d: QuoteDraft): Quote {
    const lines = d.lines
        .map((l) => {
            const qty = parseAmount(l.qty);
            const cents = Math.round(signed(l.price) * 100);
            const total = Math.round(qty * cents + Math.sign(cents) * 1e-6);
            return { id: l.id, description: l.description.trim(), qty, cents, total };
        })
        .filter((l) => l.description || l.total !== 0);

    const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
    const vat = d.vatRegistered ? Math.round(subtotal * VAT + 1e-6) : 0;
    const total = subtotal + vat;
    const percent = Math.min(parseAmount(d.deposit), 100);

    return {
        business: d.business.trim(),
        contact: [d.phone.trim(), d.email.trim(), d.vatRegistered && d.vatNumber.trim() ? `VAT no. ${d.vatNumber.trim()}` : ""].filter(Boolean),
        customer: d.customer.trim(),
        address: d.address.trim(),
        number: d.number.trim(),
        date: longDate(d.date),
        validUntil: longDate(d.date, Number(d.validDays)),
        lines: lines.map((l) => ({
            id: l.id,
            description: l.description || "Item",
            qty: String(l.qty),
            price: money(l.cents),
            total: money(l.total),
        })),
        totals: d.vatRegistered
            ? [
                  { label: "Subtotal", amount: money(subtotal) },
                  { label: "VAT at 15%", amount: money(vat) },
              ]
            : [],
        total: money(total),
        totalCents: total,
        deposit: percent > 0 ? { label: `Deposit to start (${percent}%)`, amount: money(Math.round((total * percent) / 100 + 1e-6)) } : null,
        notes: d.notes.trim(),
    };
}

export function missing(q: Quote): string[] {
    return [
        ...(q.business ? [] : ["your business name"]),
        ...(q.customer ? [] : ["your customer's name"]),
        ...(q.totalCents > 0 ? [] : ["at least one item with a price"]),
    ];
}

export function quoteMessage(q: Quote): string {
    return [
        `*Quote${q.number ? ` ${q.number}` : ""} from ${q.business}*`,
        `For ${q.customer}${q.address ? `, ${q.address}` : ""}`,
        "",
        ...q.lines.map((l) => `${l.description}${l.qty === "1" ? "" : ` (${l.qty} x ${l.price})`}: ${l.total}`),
        "",
        ...q.totals.map((t) => `${t.label}: ${t.amount}`),
        `*Total: ${q.total}*`,
        ...(q.deposit ? [`${q.deposit.label}: ${q.deposit.amount}`] : []),
        ...(q.validUntil ? [`Valid until ${q.validUntil}`] : []),
        ...(q.notes ? ["", q.notes] : []),
    ].join("\n");
}

export const fileName = (q: Quote) =>
    `Quote ${q.number} ${q.customer}`
        .replace(/[^\p{L}\p{N} ._-]+/gu, "-")
        .replace(/\s+/g, " ")
        .trim() + ".pdf";
