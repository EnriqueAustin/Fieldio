"use client";

import { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import api from "../../../../lib/api";
import { downloadFile } from "../../../../lib/download";
import { downloadCsv, csvMoney, csvDate, type CsvColumn } from "../../../../lib/csv";
import { toast } from "../../../../components/ui/use-toast";
import { BarChart3, Clock, DollarSign, Download, FileCheck2, TrendingUp, Users } from "lucide-react";
import { SageReconciliation } from "../../../../components/finance/sage-reconciliation";
import { formatZAR } from "../../../../lib/utils";

type Tab = "costing" | "timesheet" | "earnings" | "reconciliation";

interface JobCostRow {
    jobId: string;
    title: string;
    customer: string;
    tech: string | null;
    durationHours: number;
    // Same figures as the job page: material at cost price, receipts, and
    // labour from the recorded hours. invoiceTotal is the ex-VAT billed value.
    costs: { material: number; expenses: number; labour: number; labourCosted: boolean; total: number };
    invoiceTotal: number;
    complete: boolean;
    profit: number;
    margin: number;
}

interface TimesheetTech {
    tech: { id: string; name: string };
    entries: Array<{ jobId: string; title: string; customer: string; date: string; hours: number }>;
    totalHours: number;
}

interface EarningsTech {
    tech: { id: string; name: string };
    jobCount: number;
    totalRevenue: number;
    totalLaborValue: number;
}

const hoursAndMinutes = (hours: number) => {
    const minutes = Math.round(hours * 60);
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

export default function ReportsPage() {
    const [tab, setTab] = useState<Tab>("costing");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [exporting, setExporting] = useState<string | null>(null);

    // The From/To pickers now drive the reports (not just the Sage CSVs): the
    // range is part of each query key, so changing it (or the tab) refetches.
    const rangeParams = () => {
        const p: Record<string, string> = {};
        if (from) p.from = from;
        if (to) p.to = to;
        return p;
    };

    const costing = useQuery({
        queryKey: ["report", "costing", from, to],
        queryFn: () =>
            api.get("/analytics/job-costing", { params: rangeParams() }).then((r) => r.data.data.report),
        enabled: tab === "costing",
        placeholderData: keepPreviousData,
    });
    const timesheet = useQuery({
        queryKey: ["report", "timesheet", from, to],
        queryFn: () =>
            api.get("/analytics/timesheet", { params: rangeParams() }).then((r) => r.data.data.report),
        enabled: tab === "timesheet",
        placeholderData: keepPreviousData,
    });
    const earnings = useQuery({
        queryKey: ["report", "earnings", from, to],
        queryFn: () =>
            api.get("/analytics/tech-earnings", { params: rangeParams() }).then((r) => r.data.data.report),
        enabled: tab === "earnings",
        placeholderData: keepPreviousData,
    });

    const costingData = costing.data as { summary: any; jobs: JobCostRow[] } | undefined;
    const timesheetData = timesheet.data as { technicians: TimesheetTech[]; totalHours: number } | undefined;
    const earningsData = earnings.data as { technicians: EarningsTech[]; totals: any } | undefined;

    const runExport = async (key: string, path: string, label: string, dateFiltered: boolean, markExported = false) => {
        setExporting(key);
        try {
            await downloadFile(
                path,
                `${label}.csv`,
                {
                    ...(dateFiltered ? { from: from || undefined, to: to || undefined } : {}),
                    ...(markExported ? { markExported: "true" } : {}),
                }
            );
        } catch {
            toast({ title: `Failed to export ${label}`, variant: "destructive" });
        } finally {
            setExporting(null);
        }
    };

    const sageExports: { key: string; path: string; label: string; dated: boolean; markExported?: boolean; hint?: string }[] = [
        // The invoices download is the Sage import itself, so it marks what it contains as exported.
        { key: "invoices", path: "/finance/export/sage/invoices", label: "Sage Invoices", dated: true, markExported: true, hint: "Downloads invoices and credit notes for Sage and marks the invoices exported" },
        { key: "invoices-preview", path: "/finance/export/sage/invoices", label: "Preview Sage Invoices", dated: true, hint: "Same file, without marking anything exported" },
        { key: "receipts", path: "/finance/export/sage/payments", label: "Sage Receipts", dated: true },
        { key: "expenses", path: "/finance/export/sage/expenses", label: "Sage Expenses", dated: true },
        { key: "job-costing", path: "/finance/export/sage/job-costing", label: "Sage Job Costing", dated: true },
        { key: "customers", path: "/finance/export/sage/customers", label: "Sage Customers", dated: false },
    ];

    const fmt = (n: number) => formatZAR(n);

    // Filename suffix reflecting the selected range, e.g. "_2026-01-01_to_2026-01-31".
    const rangeSuffix = from || to ? `_${from || "start"}_to_${to || "today"}` : "";

    // Export the active tab's visible data client-side. Money is a plain decimal
    // and dates are ISO, so a spreadsheet / Sage imports them cleanly. The
    // reconciliation tab owns its own export controls (per-bucket) in its component.
    const canExportTab =
        (tab === "costing" && !!costingData?.jobs.length) ||
        (tab === "timesheet" && !!timesheetData?.technicians.length) ||
        (tab === "earnings" && !!earningsData?.technicians.length);

    const exportTab = () => {
        if (tab === "costing" && costingData?.jobs.length) {
            const cols: CsvColumn<JobCostRow>[] = [
                { header: "Job", value: (j) => j.title },
                { header: "Customer", value: (j) => j.customer },
                { header: "Technician", value: (j) => j.tech ?? "" },
                { header: "Hours", value: (j) => j.durationHours },
                { header: "Costs", value: (j) => csvMoney(j.costs.total) },
                { header: "Invoice", value: (j) => csvMoney(j.invoiceTotal) },
                { header: "Profit", value: (j) => csvMoney(j.profit) },
                { header: "Margin %", value: (j) => j.margin },
            ];
            downloadCsv(`job-costing${rangeSuffix}.csv`, cols, costingData.jobs);
        } else if (tab === "timesheet" && timesheetData?.technicians.length) {
            // Flatten the per-technician groups into one row per entry.
            const rows = timesheetData.technicians.flatMap((t) =>
                t.entries.map((e) => ({ tech: t.tech.name, ...e }))
            );
            const cols: CsvColumn<(typeof rows)[number]>[] = [
                { header: "Technician", value: (r) => r.tech },
                { header: "Date", value: (r) => csvDate(r.date) },
                { header: "Job", value: (r) => r.title },
                { header: "Customer", value: (r) => r.customer },
                { header: "Hours", value: (r) => r.hours },
            ];
            downloadCsv(`timesheet${rangeSuffix}.csv`, cols, rows);
        } else if (tab === "earnings" && earningsData?.technicians.length) {
            const cols: CsvColumn<EarningsTech>[] = [
                { header: "Technician", value: (t) => t.tech.name },
                { header: "Jobs", value: (t) => t.jobCount },
                { header: "Revenue", value: (t) => csvMoney(t.totalRevenue) },
                { header: "Labour value", value: (t) => csvMoney(t.totalLaborValue) },
            ];
            downloadCsv(`tech-earnings${rangeSuffix}.csv`, cols, earningsData.technicians);
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
                <div>
                    <h1 className="page-title">Reports</h1>
                    <p className="page-subtitle">Job costing, timesheets, and technician earnings.</p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <div className="flex flex-col gap-1">
                        <label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">From</label>
                        <input
                            type="date"
                            value={from}
                            onChange={(e) => setFrom(e.target.value)}
                            className="rounded-lg border border-border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]"
                        />
                    </div>
                    <div className="flex flex-col gap-1">
                        <label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">To</label>
                        <input
                            type="date"
                            value={to}
                            onChange={(e) => setTo(e.target.value)}
                            className="rounded-lg border border-border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]"
                        />
                    </div>
                    {sageExports.map((exp) => (
                        <button
                            key={exp.key}
                            onClick={() => runExport(exp.key, exp.path, exp.label, exp.dated, exp.markExported)}
                            title={exp.hint}
                            disabled={exporting !== null}
                            className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium transition hover:bg-slate-50 disabled:opacity-50"
                        >
                            <Download className="h-4 w-4" />
                            {exporting === exp.key ? "Exporting…" : exp.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-b border-border">
                <div className="flex gap-1">
                    {([
                        { key: "costing" as Tab, label: "Job Costing", icon: BarChart3 },
                        { key: "timesheet" as Tab, label: "Timesheet", icon: Clock },
                        { key: "earnings" as Tab, label: "Tech Earnings", icon: Users },
                        { key: "reconciliation" as Tab, label: "Sage Reconciliation", icon: FileCheck2 },
                    ]).map(t => (
                        <button key={t.key} onClick={() => setTab(t.key)}
                            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition ${tab === t.key ? "border-slate-900 text-slate-900" : "border-transparent text-muted-foreground hover:text-slate-700"}`}>
                            <t.icon className="h-4 w-4" />{t.label}
                        </button>
                    ))}
                </div>
                {tab !== "reconciliation" && (
                    <button
                        onClick={exportTab}
                        disabled={!canExportTab}
                        className="mb-1 inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium transition hover:bg-slate-50 disabled:opacity-50"
                    >
                        <Download className="h-4 w-4" />
                        Export CSV
                    </button>
                )}
            </div>

            {tab === "costing" && costingData && (
                <div className="space-y-4">
                    <p className="text-xs text-muted-foreground">
                        Same figures as each job page: revenue is ex VAT, materials are at cost price, plus
                        receipts and labour from the recorded hours
                        {costingData.summary?.labourIncluded ? "" : " (no labour cost yet: set hourly cost rates under Team)"}.
                        {costingData.summary?.incompleteJobs > 0 &&
                            ` ${costingData.summary.incompleteJobs} job(s) have items or hours with no cost rate, so their margin is overstated.`}
                    </p>
                    <div className="grid gap-4 md:grid-cols-4">
                        <div className="surface-card p-5">
                            <div className="flex items-center gap-3"><DollarSign className="h-5 w-5 text-emerald-600" /><div>
                                <p className="text-2xl font-semibold">{fmt(costingData.summary.totalRevenue)}</p>
                                <p className="text-xs text-muted-foreground">Total revenue</p>
                            </div></div>
                        </div>
                        <div className="surface-card p-5">
                            <div className="flex items-center gap-3"><BarChart3 className="h-5 w-5 text-blue-600" /><div>
                                <p className="text-2xl font-semibold">{fmt(costingData.summary.totalCosts)}</p>
                                <p className="text-xs text-muted-foreground">Total costs</p>
                            </div></div>
                        </div>
                        <div className="surface-card p-5">
                            <div className="flex items-center gap-3"><TrendingUp className="h-5 w-5 text-emerald-600" /><div>
                                <p className="text-2xl font-semibold">{fmt(costingData.summary.totalProfit)}</p>
                                <p className="text-xs text-muted-foreground">Total profit</p>
                            </div></div>
                        </div>
                        <div className="surface-card p-5">
                            <div className="flex items-center gap-3"><BarChart3 className="h-5 w-5 text-amber-600" /><div>
                                <p className="text-2xl font-semibold">{costingData.summary.avgMargin}%</p>
                                <p className="text-xs text-muted-foreground">Avg margin</p>
                            </div></div>
                        </div>
                    </div>
                    <div className="surface-card overflow-hidden">
                        <table className="w-full">
                            <thead><tr className="border-b border-border/60 bg-slate-50/50">
                                <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Job</th>
                                <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Customer</th>
                                <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Tech</th>
                                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Hours</th>
                                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Costs</th>
                                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Invoice</th>
                                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Profit</th>
                                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Margin</th>
                            </tr></thead>
                            <tbody className="divide-y divide-border/60">
                                {costingData.jobs.map(j => (
                                    <tr key={j.jobId} className="hover:bg-slate-50/70">
                                        <td className="px-4 py-3 text-sm font-medium">{j.title}</td>
                                        <td className="px-4 py-3 text-sm">{j.customer}</td>
                                        <td className="px-4 py-3 text-sm">{j.tech || "—"}</td>
                                        <td className="px-4 py-3 text-sm text-right tabular-nums">{j.durationHours}h</td>
                                        <td className="px-4 py-3 text-sm text-right tabular-nums">{fmt(j.costs.total)}{!j.complete && <span title="Some cost data is missing" className="ml-1 text-amber-600">*</span>}</td>
                                        <td className="px-4 py-3 text-sm text-right tabular-nums">{fmt(j.invoiceTotal)}</td>
                                        <td className={`px-4 py-3 text-sm text-right tabular-nums font-medium ${j.profit >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{fmt(j.profit)}</td>
                                        <td className={`px-4 py-3 text-sm text-right tabular-nums ${j.margin >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{j.margin}%</td>
                                    </tr>
                                ))}
                                {costingData.jobs.length === 0 && (
                                    <tr><td colSpan={8} className="py-12 text-center text-sm text-muted-foreground">No completed jobs in this period</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {tab === "timesheet" && timesheetData && (
                <div className="space-y-4">
                    <div className="surface-card p-5">
                        <p className="text-sm text-muted-foreground">Total hours this period</p>
                        <p className="text-3xl font-semibold">{hoursAndMinutes(timesheetData.totalHours)}</p>
                    </div>
                    {timesheetData.technicians.map(t => (
                        <div key={t.tech.id} className="surface-card overflow-hidden">
                            <div className="px-6 py-4 border-b border-border/60 bg-slate-50/50 flex justify-between items-center">
                                <div>
                                    <p className="font-medium">{t.tech.name}</p>
                                    <p className="text-xs text-muted-foreground">{t.entries.length} entries</p>
                                </div>
                                <p className="text-lg font-semibold">{hoursAndMinutes(t.totalHours)}</p>
                            </div>
                            <table className="w-full">
                                <thead><tr className="border-b border-border/40">
                                    <th className="px-6 py-2 text-left text-[11px] font-semibold uppercase text-muted-foreground">Date</th>
                                    <th className="px-6 py-2 text-left text-[11px] font-semibold uppercase text-muted-foreground">Job</th>
                                    <th className="px-6 py-2 text-left text-[11px] font-semibold uppercase text-muted-foreground">Customer</th>
                                    <th className="px-6 py-2 text-right text-[11px] font-semibold uppercase text-muted-foreground">Hours</th>
                                </tr></thead>
                                <tbody className="divide-y divide-border/40">
                                    {t.entries.map((e, i) => (
                                        <tr key={i} className="hover:bg-slate-50/70">
                                            <td className="px-6 py-2 text-sm">{e.date}</td>
                                            <td className="px-6 py-2 text-sm">{e.title}</td>
                                            <td className="px-6 py-2 text-sm">{e.customer}</td>
                                            <td className="px-6 py-2 text-sm text-right tabular-nums">{hoursAndMinutes(e.hours)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ))}
                    {timesheetData.technicians.length === 0 && (
                        <div className="surface-card p-12 text-center text-sm text-muted-foreground">No timesheet data for this period</div>
                    )}
                </div>
            )}

            {tab === "earnings" && earningsData && (
                <div className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-3">
                        <div className="surface-card p-5"><p className="text-sm text-muted-foreground">Total jobs</p><p className="text-2xl font-semibold">{earningsData.totals.jobs}</p></div>
                        <div className="surface-card p-5"><p className="text-sm text-muted-foreground">Total revenue</p><p className="text-2xl font-semibold">{fmt(earningsData.totals.revenue)}</p></div>
                        <div className="surface-card p-5"><p className="text-sm text-muted-foreground">Total labor value</p><p className="text-2xl font-semibold">{fmt(earningsData.totals.laborValue)}</p></div>
                    </div>
                    <div className="surface-card overflow-hidden">
                        <table className="w-full">
                            <thead><tr className="border-b border-border/60 bg-slate-50/50">
                                <th className="px-6 py-3 text-left text-[11px] font-semibold uppercase text-muted-foreground">Technician</th>
                                <th className="px-6 py-3 text-right text-[11px] font-semibold uppercase text-muted-foreground">Jobs</th>
                                <th className="px-6 py-3 text-right text-[11px] font-semibold uppercase text-muted-foreground">Revenue</th>
                                <th className="px-6 py-3 text-right text-[11px] font-semibold uppercase text-muted-foreground">Labour value</th>
                            </tr></thead>
                            <tbody className="divide-y divide-border/60">
                                {earningsData.technicians.map(t => (
                                    <tr key={t.tech.id} className="hover:bg-slate-50/70">
                                        <td className="px-6 py-3.5 text-sm font-medium">{t.tech.name}</td>
                                        <td className="px-6 py-3.5 text-sm text-right tabular-nums">{t.jobCount}</td>
                                        <td className="px-6 py-3.5 text-sm text-right tabular-nums">{fmt(t.totalRevenue)}</td>
                                        <td className="px-6 py-3.5 text-sm text-right tabular-nums font-medium">{fmt(t.totalLaborValue)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {tab === "reconciliation" && <SageReconciliation from={from} to={to} />}
        </div>
    );
}
