"use client";

import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AgedDebtorsCard,
  AGING_BUCKETS,
  useAgedDebtors,
  type AgingData,
} from "@/components/invoices/aged-debtors";
import { formatMoney } from "@/components/dashboard/shared";
import { downloadCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";

type Row = AgingData["customers"][number];

const lateness = (days: number) =>
  days < 1 ? "Not yet due" : `${days} day${days === 1 ? "" : "s"} late`;

export default function AgedDebtorsPage() {
  const { data, isLoading } = useAgedDebtors();
  const rows = data?.customers ?? [];

  const exportCsv = () =>
    downloadCsv<Row>(
      `aged-debtors-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { header: "Customer", value: (r) => r.customer.name },
        { header: "Phone", value: (r) => r.customer.phone },
        { header: "Email", value: (r) => r.customer.email },
        ...AGING_BUCKETS.map((b) => ({
          header: b.label,
          value: (r: Row) => r.amounts[b.key].toFixed(2),
        })),
        { header: "Total", value: (r) => r.total.toFixed(2) },
        { header: "Oldest (days late)", value: (r) => r.oldestDays },
      ],
      rows,
    );

  return (
    <div className="space-y-6">
      <Link
        href="/invoices"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to invoices
      </Link>

      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="page-title">Aged debtors</h1>
          <p className="page-subtitle">
            Who owes money, and how late it is. Most overdue first.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/invoices/overdue">
            <Button variant="outline">Send reminders</Button>
          </Link>
          <Button
            variant="outline"
            className="gap-2"
            onClick={exportCsv}
            disabled={!rows.length}
          >
            <Download className="h-4 w-4" /> Export CSV
          </Button>
        </div>
      </div>

      <AgedDebtorsCard showLink={false} />

      {isLoading ? (
        <div className="surface-card h-64 animate-pulse" />
      ) : rows.length === 0 ? null : (
        <div className="surface-card overflow-hidden">
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-border/60 bg-slate-50/70 text-xs text-muted-foreground">
                <tr>
                  <th className="px-5 py-2.5 text-left font-medium">
                    Customer
                  </th>
                  {AGING_BUCKETS.map((b) => (
                    <th
                      key={b.key}
                      className="whitespace-nowrap px-3 py-2.5 text-right font-medium"
                    >
                      {b.label}
                    </th>
                  ))}
                  <th className="px-5 py-2.5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {rows.map((r) => (
                  <tr key={r.customer.id} className="hover:bg-slate-50/60">
                    <td className="max-w-[16rem] px-5 py-3">
                      <Link
                        href={`/customers/${r.customer.id}`}
                        className="block truncate font-medium hover:text-blue-600"
                      >
                        {r.customer.name}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {lateness(r.oldestDays)}
                      </span>
                    </td>
                    {AGING_BUCKETS.map((b) => (
                      <td
                        key={b.key}
                        className={cn(
                          "whitespace-nowrap px-3 py-3 text-right tabular-nums",
                          r.amounts[b.key] > 0
                            ? b.text
                            : "text-muted-foreground/50",
                        )}
                      >
                        {r.amounts[b.key] > 0
                          ? formatMoney(r.amounts[b.key])
                          : "—"}
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums">
                      {formatMoney(r.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-border/60 md:hidden">
            {rows.map((r) => (
              <li key={r.customer.id}>
                <Link
                  href={`/customers/${r.customer.id}`}
                  className="block space-y-2 px-4 py-3 active:bg-slate-50"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate font-medium">
                      {r.customer.name}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {formatMoney(r.total)}
                    </span>
                  </div>
                  <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
                    {AGING_BUCKETS.map((b) =>
                      r.amounts[b.key] > 0 ? (
                        <div
                          key={b.key}
                          className={b.bar}
                          style={{
                            width: `${(r.amounts[b.key] / r.total) * 100}%`,
                          }}
                        />
                      ) : null,
                    )}
                  </div>
                  <p
                    className={cn(
                      "text-xs",
                      r.oldestDays > 30
                        ? "text-rose-700"
                        : "text-muted-foreground",
                    )}
                  >
                    {lateness(r.oldestDays)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
