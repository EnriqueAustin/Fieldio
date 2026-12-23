import { prisma } from "@fieldio/database";

export const AGING_BUCKETS = [
  "current",
  "d1_30",
  "d31_60",
  "d61_90",
  "d90_plus",
] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
type Amounts = Record<AgingBucket, number>;

const DAY_MS = 86_400_000;
const zero = (): Amounts => ({
  current: 0,
  d1_30: 0,
  d31_60: 0,
  d61_90: 0,
  d90_plus: 0,
});
const cents = (n: number) => Math.round(n * 100) / 100;

/** Days past due decide the bucket; an invoice with no due date, or not yet due, is current. */
export function bucketFor(dueDate: Date | null, now: Date): AgingBucket {
  if (!dueDate) return "current";
  const days = Math.floor((now.getTime() - dueDate.getTime()) / DAY_MS);
  if (days < 1) return "current";
  if (days <= 30) return "d1_30";
  if (days <= 60) return "d31_60";
  if (days <= 90) return "d61_90";
  return "d90_plus";
}

export interface AgingRow {
  balance: number;
  dueDate: Date | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
  };
}

export function summarizeAging(rows: AgingRow[], now: Date) {
  const totals = zero();
  const counts = zero();
  const byCustomer = new Map<
    string,
    {
      customer: AgingRow["customer"];
      amounts: Amounts;
      total: number;
      oldestDays: number;
    }
  >();
  for (const r of rows) {
    if (!(r.balance > 0)) continue;
    const b = bucketFor(r.dueDate, now);
    totals[b] += r.balance;
    counts[b] += 1;
    const entry = byCustomer.get(r.customer.id) ?? {
      customer: r.customer,
      amounts: zero(),
      total: 0,
      oldestDays: 0,
    };
    entry.amounts[b] += r.balance;
    entry.total += r.balance;
    if (r.dueDate)
      entry.oldestDays = Math.max(
        entry.oldestDays,
        Math.floor((now.getTime() - r.dueDate.getTime()) / DAY_MS),
      );
    byCustomer.set(r.customer.id, entry);
  }
  const round = (a: Amounts) =>
    Object.fromEntries(AGING_BUCKETS.map((k) => [k, cents(a[k])])) as Amounts;
  const customers = [...byCustomer.values()]
    .map((c) => ({ ...c, amounts: round(c.amounts), total: cents(c.total) }))
    // Most money overdue longest first: that is who to chase.
    .sort(
      (a, b) =>
        b.total - b.amounts.current - (a.total - a.amounts.current) ||
        b.total - a.total,
    );
  const grand = cents(AGING_BUCKETS.reduce((s, k) => s + totals[k], 0));
  return {
    totals: round(totals),
    counts,
    total: grand,
    overdue: cents(grand - totals.current),
    customers,
  };
}

export async function getAgedDebtors(companyId: string, now = new Date()) {
  const invoices = await prisma.invoice.findMany({
    where: {
      companyId,
      deletedAt: null,
      voidedAt: null,
      status: { in: ["SENT", "PARTIAL", "OVERDUE"] },
      balance: { gt: 0 },
    },
    select: {
      balance: true,
      dueDate: true,
      job: {
        select: {
          customer: {
            select: { id: true, name: true, phone: true, email: true },
          },
        },
      },
    },
  });
  return summarizeAging(
    invoices.flatMap((i) => i.job ? [{
      balance: Number(i.balance),
      dueDate: i.dueDate,
      customer: i.job.customer,
    }] : []),
    now,
  );
}
