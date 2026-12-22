"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Banknote, Briefcase, FileText, Hourglass, TrendingUp } from "lucide-react";
import api from "../../lib/api";
import { cn } from "../../lib/utils";
import { formatMoney } from "./shared";

type Period = "week" | "month";

interface PeriodSummary {
  range: { from: string; to: string };
  cashCollected: number;
  invoiced: { count: number; exVat: number; vat: number; total: number };
  outstanding: { count: number; amount: number; overdueCount: number; overdueAmount: number };
  jobsCompleted: number;
  // Null for roles that may not see cost data.
  margin: { revenue: number; cost: number; profit: number; marginPct: number | null; incompleteJobs: number } | null;
}

const rangeLabel = (r: { from: string; to: string }) => {
  const fmt = new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", timeZone: "Africa/Johannesburg" });
  return `${fmt.format(new Date(r.from))} to ${fmt.format(new Date(r.to))}`;
};

function Tile({
  icon: Icon,
  label,
  value,
  sub,
  href,
  tone,
}: {
  icon: typeof Banknote;
  label: string;
  value: string;
  sub?: string;
  href?: string;
  tone?: string;
}) {
  const body = (
    <div className="rounded-lg border border-border/60 bg-white p-4 h-full">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <div className={cn("mt-1.5 text-xl font-semibold tabular-nums", tone)}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
  return href ? (
    <Link href={href} className="block transition hover:-translate-y-0.5">
      {body}
    </Link>
  ) : (
    body
  );
}

export function WeekSummaryCard() {
  const [period, setPeriod] = useState<Period>("week");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["period-summary", period],
    queryFn: () => {
      const params: Record<string, string> = {};
      if (period === "month") {
        const now = new Date();
        params.from = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)).toISOString().slice(0, 10);
      }
      return api.get("/analytics/period-summary", { params }).then((r) => r.data.data.summary as PeriodSummary);
    },
    staleTime: 60_000,
  });

  return (
    <section className="surface-card p-5" aria-label="How we did">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{period === "week" ? "How did we do this week?" : "How did we do this month?"}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {data ? `${rangeLabel(data.range)}. Amounts include VAT unless marked ex VAT.` : "Cash in, billed, owed and margin."}
          </p>
        </div>
        <div role="tablist" aria-label="Period" className="inline-flex rounded-lg border border-border bg-white p-0.5">
          {(["week", "month"] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              onClick={() => setPeriod(p)}
              className={cn(
                "rounded-md px-3 py-1 text-xs font-medium transition",
                period === p ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50",
              )}
            >
              {p === "week" ? "This week" : "This month"}
            </button>
          ))}
        </div>
      </div>

      {isLoading && <div className="mt-4 h-24 animate-pulse rounded-lg bg-slate-100" />}
      {isError && <p className="mt-4 text-sm text-rose-700">Could not load the summary. Please refresh.</p>}

      {data && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Tile icon={Banknote} label="Cash collected" value={formatMoney(data.cashCollected)} tone="text-emerald-700" />
          <Tile
            icon={FileText}
            label="Invoiced"
            value={formatMoney(data.invoiced.total)}
            sub={`${data.invoiced.count} invoice${data.invoiced.count === 1 ? "" : "s"}, ${formatMoney(data.invoiced.exVat)} ex VAT`}
            href="/invoices"
          />
          <Tile
            icon={Hourglass}
            label="Still owed"
            value={formatMoney(data.outstanding.amount)}
            sub={
              data.outstanding.overdueCount > 0
                ? `${formatMoney(data.outstanding.overdueAmount)} overdue (${data.outstanding.overdueCount})`
                : "Nothing overdue"
            }
            href="/invoices/overdue"
            tone={data.outstanding.overdueCount > 0 ? "text-rose-600" : undefined}
          />
          <Tile icon={Briefcase} label="Jobs completed" value={String(data.jobsCompleted)} href="/jobs" />
          {data.margin && (
            <Tile
              icon={TrendingUp}
              label="Margin on completed jobs"
              value={data.margin.marginPct === null ? "—" : `${data.margin.marginPct}%`}
              sub={`${formatMoney(data.margin.profit)} profit${data.margin.incompleteJobs > 0 ? `, ${data.margin.incompleteJobs} job(s) missing cost data` : ""}`}
              href="/reports"
            />
          )}
        </div>
      )}
    </section>
  );
}
