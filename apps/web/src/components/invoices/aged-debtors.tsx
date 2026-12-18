"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import api from "../../lib/api";
import { cn } from "../../lib/utils";
import { formatMoney } from "../dashboard/shared";

export const AGING_BUCKETS = [
  {
    key: "current",
    label: "Not yet due",
    bar: "bg-slate-300",
    text: "text-foreground",
  },
  {
    key: "d1_30",
    label: "1–30 days",
    bar: "bg-amber-300",
    text: "text-amber-700",
  },
  {
    key: "d31_60",
    label: "31–60 days",
    bar: "bg-amber-500",
    text: "text-amber-800",
  },
  {
    key: "d61_90",
    label: "61–90 days",
    bar: "bg-rose-400",
    text: "text-rose-700",
  },
  {
    key: "d90_plus",
    label: "90+ days",
    bar: "bg-rose-600",
    text: "text-rose-800",
  },
] as const;

export type AgingKey = (typeof AGING_BUCKETS)[number]["key"];
type Amounts = Record<AgingKey, number>;

export interface AgingData {
  totals: Amounts;
  counts: Amounts;
  total: number;
  overdue: number;
  customers: {
    customer: {
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
    };
    amounts: Amounts;
    total: number;
    oldestDays: number;
  }[];
}

export function useAgedDebtors() {
  return useQuery<AgingData>({
    queryKey: ["invoices", "aging"],
    queryFn: () => api.get("/finance/invoices/aging").then((r) => r.data.data),
    staleTime: 60_000,
  });
}

/** Proportional bar of what is owed, by how late it is. */
export function AgingBar({
  totals,
  total,
  className,
}: {
  totals: Amounts;
  total: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-2.5 overflow-hidden rounded-full bg-muted",
        className,
      )}
      role="img"
      aria-label="Money owed by age"
    >
      {total > 0 &&
        AGING_BUCKETS.map((b) =>
          totals[b.key] > 0 ? (
            <div
              key={b.key}
              className={b.bar}
              style={{ width: `${(totals[b.key] / total) * 100}%` }}
            />
          ) : null,
        )}
    </div>
  );
}

export function AgedDebtorsCard({ className, showLink = true }: { className?: string; showLink?: boolean }) {
  const { data, isLoading, isError } = useAgedDebtors();

  return (
    <div className={cn("surface-card p-5", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Aged debtors</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Unpaid invoices by how late they are
          </p>
        </div>
        {showLink && (
        <Link
          href="/invoices/aged"
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
        >
          Who owes <ArrowUpRight className="h-3 w-3" />
        </Link>
        )}
      </div>

      {isLoading ? (
        <div className="mt-4 h-20 animate-pulse rounded-lg bg-muted" />
      ) : isError || !data ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Couldn&apos;t load balances.
        </p>
      ) : data.total === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Nothing outstanding. Every sent invoice is paid.
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-2xl font-semibold tabular-nums">
              {formatMoney(data.total)}
            </span>
            <span className="text-sm text-muted-foreground">
              outstanding ·{" "}
              <span
                className={data.overdue > 0 ? "font-medium text-rose-700" : ""}
              >
                {formatMoney(data.overdue)} overdue
              </span>
            </span>
          </div>
          <AgingBar totals={data.totals} total={data.total} className="mt-3" />
          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {AGING_BUCKETS.map((b) => (
              <div key={b.key} className="min-w-0">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span
                    className={cn("h-2 w-2 shrink-0 rounded-full", b.bar)}
                  />
                  {b.label}
                </dt>
                <dd
                  className={cn(
                    "mt-0.5 truncate text-sm font-semibold tabular-nums",
                    data.totals[b.key] > 0 ? b.text : "text-muted-foreground",
                  )}
                >
                  {formatMoney(data.totals[b.key])}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}
