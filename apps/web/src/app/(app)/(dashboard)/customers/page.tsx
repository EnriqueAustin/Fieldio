"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import api from "../../../../lib/api";
import { formatDistanceToNowStrict } from "date-fns";
import { Plus, Search, Users, Phone, Building, Upload, Download } from "lucide-react";
import { cn } from "../../../../lib/utils";
import { formatMoney } from "../../../../components/dashboard/shared";
import { downloadCsv, csvSlug, type CsvColumn } from "../../../../lib/csv";
import { toast } from "../../../../components/ui/use-toast";

interface Customer {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    status: string;
    _count: { properties: number; jobs: number };
    outstanding?: number;
    overdue?: number;
    lastJobAt?: string | null;
}

const lastJobLabel = (iso?: string | null) =>
    iso ? formatDistanceToNowStrict(new Date(iso), { addSuffix: true }) : "No jobs yet";

function Balance({ c }: { c: Customer }) {
    const owed = c.outstanding ?? 0;
    if (owed <= 0) return <span className="text-muted-foreground">—</span>;
    return (
        <span className="text-right">
            <span className={cn("font-medium tabular-nums", (c.overdue ?? 0) > 0 ? "text-rose-700" : "text-foreground")}>
                {formatMoney(owed)}
            </span>
            {(c.overdue ?? 0) > 0 && (
                <span className="block text-[11px] text-rose-600">{formatMoney(c.overdue ?? 0)} overdue</span>
            )}
        </span>
    );
}

const PAGE_SIZE = 24;

const ArchivedTag = () => (
    <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-slate-600">Archived</span>
);

export default function CustomersPage() {
    const [search, setSearch] = useState("");
    const [submittedSearch, setSubmittedSearch] = useState("");
    const [page, setPage] = useState(1);
    const [owingOnly, setOwingOnly] = useState(false);
    const [includeArchived, setIncludeArchived] = useState(false);
    const listFilters = `${owingOnly ? "&owing=true" : ""}${includeArchived ? "&includeArchived=true" : ""}`;

    // The API pages at a fixed size; without paging the UI silently showed only
    // the first slice, so a company past that count could not reach the rest.
    const { data, isLoading: loading } = useQuery({
        queryKey: ["customers", submittedSearch, page, owingOnly, includeArchived],
        queryFn: () =>
            api
                .get(
                    `/customers?search=${encodeURIComponent(submittedSearch)}&page=${page}&limit=${PAGE_SIZE}${listFilters}`
                )
                .then((res) => res.data.data),
        placeholderData: (prev) => prev,
    });
    const customers: Customer[] = data?.items ?? [];
    const total: number = data?.total ?? 0;
    const totalPages: number = data?.totalPages ?? 1;

    const runSearch = (term: string) => {
        setSubmittedSearch(term);
        setPage(1);
    };

    // Export every customer matching the current search — not just the visible
    // page. Loops the paginated endpoint with a high limit, capped.
    const [exporting, setExporting] = useState(false);
    const [exportCount, setExportCount] = useState(0);

    const exportAll = async () => {
        const EXPORT_LIMIT = 200;
        const EXPORT_CAP = 10000;
        setExporting(true);
        setExportCount(0);
        try {
            const all: Customer[] = [];
            let p = 1;
            let pages = 1;
            do {
                const res = await api
                    .get(`/customers?search=${encodeURIComponent(submittedSearch)}&page=${p}&limit=${EXPORT_LIMIT}${listFilters}`)
                    .then((r) => r.data.data);
                all.push(...((res?.items ?? []) as Customer[]));
                pages = res?.totalPages ?? 1;
                setExportCount(all.length);
                p++;
            } while (p <= pages && all.length < EXPORT_CAP);

            const cols: CsvColumn<Customer>[] = [
                { header: "Name", value: (c) => c.name },
                { header: "Email", value: (c) => c.email ?? "" },
                { header: "Phone", value: (c) => c.phone ?? "" },
                { header: "Status", value: (c) => c.status },
                { header: "Sites", value: (c) => c._count.properties },
                { header: "Jobs", value: (c) => c._count.jobs },
                { header: "Last job", value: (c) => (c.lastJobAt ? c.lastJobAt.slice(0, 10) : "") },
                { header: "Owes", value: (c) => (c.outstanding ?? 0).toFixed(2) },
                { header: "Overdue", value: (c) => (c.overdue ?? 0).toFixed(2) },
            ];
            const parts = ["customers", submittedSearch ? csvSlug(submittedSearch) : ""].filter(Boolean);
            downloadCsv(`${parts.join("-")}.csv`, cols, all);
        } catch {
            toast({ title: "Failed to export customers", variant: "destructive" });
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div>
                    <h1 className="page-title">Customers</h1>
                    <p className="page-subtitle">
                        {total > 0
                            ? `${total} ${total === 1 ? "customer" : "customers"}${submittedSearch ? ` matching “${submittedSearch}”` : ""}`
                            : "View and manage your client base."}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={exportAll}
                        disabled={exporting || total === 0}
                        title="Exports every customer matching the current search, across all pages"
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 transition disabled:opacity-50"
                    >
                        <Download className="h-4 w-4" />
                        {exporting ? `Exporting… ${exportCount}` : "Export all matches"}
                    </button>
                    <Link
                        href="/customers/import"
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 transition"
                    >
                        <Upload className="h-4 w-4" />
                        Import
                    </Link>
                    <Link
                        href="/customers/new"
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition"
                    >
                        <Plus className="h-4 w-4" />
                        New customer
                    </Link>
                </div>
            </div>

            <div className="surface-card flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                <div className="inline-flex shrink-0 rounded-lg border border-border bg-background/60 p-0.5 text-sm">
                    {[
                        { key: false, label: "All" },
                        { key: true, label: "Owes money" },
                    ].map((opt) => (
                        <button
                            key={opt.label}
                            type="button"
                            onClick={() => {
                                setOwingOnly(opt.key);
                                setPage(1);
                            }}
                            className={cn(
                                "rounded-md px-3 py-1.5 font-medium transition",
                                owingOnly === opt.key ? "bg-slate-900 text-white" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        runSearch(search);
                    }}
                    className="relative flex-1"
                >
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search by name, email, or phone…"
                        className="w-full rounded-lg border border-border bg-background/60 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]"
                    />
                </form>
                <label className="flex shrink-0 items-center gap-2 px-1 text-sm text-muted-foreground">
                    <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={includeArchived}
                        onChange={(e) => {
                            setIncludeArchived(e.target.checked);
                            setPage(1);
                        }}
                    />
                    Include archived
                </label>
            </div>

            {loading ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {[...Array(6)].map((_, i) => (
                        <div key={i} className="surface-card p-5 h-28 animate-pulse" />
                    ))}
                </div>
            ) : customers.length === 0 ? (
                <div className="surface-card flex flex-col items-center text-center py-16 px-6">
                    <div className="h-12 w-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                        <Users className="h-5 w-5" />
                    </div>
                    {owingOnly || submittedSearch ? (
                        <p className="mt-3 text-sm font-medium">
                            {owingOnly ? "Nobody owes you money right now" : "No customers match that search"}
                        </p>
                    ) : (
                        <>
                            <p className="mt-3 text-sm font-medium">No customers yet</p>
                            <p className="text-xs text-muted-foreground mt-1">Add your first customer to get started.</p>
                            <Link
                                href="/customers/new"
                                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-800"
                            >
                                <Plus className="h-4 w-4" /> New customer
                            </Link>
                        </>
                    )}
                </div>
            ) : (
                <>
                    <div className="surface-card hidden overflow-x-auto md:block">
                        <table className="w-full text-sm">
                            <thead className="border-b border-border/70 bg-slate-50/70 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                                <tr>
                                    <th className="px-4 py-2.5">Customer</th>
                                    <th className="px-4 py-2.5">Phone</th>
                                    <th className="hidden px-4 py-2.5 text-right xl:table-cell">Sites</th>
                                    <th className="hidden px-4 py-2.5 text-right xl:table-cell">Jobs</th>
                                    <th className="px-4 py-2.5">Last job</th>
                                    <th className="px-4 py-2.5 text-right">Owes</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                                {customers.map((c) => (
                                    <tr key={c.id} className="group hover:bg-slate-50/80">
                                        <td className="px-4 py-3">
                                            <Link href={`/customers/${c.id}`} className="font-medium hover:underline">
                                                {c.name}
                                            </Link>
                                            {c.status === "ARCHIVED" && <ArchivedTag />}
                                            {c.email && <p className="max-w-[14rem] truncate text-xs text-muted-foreground">{c.email}</p>}
                                        </td>
                                        <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                                            {c.phone ? (
                                                <a href={`tel:${c.phone}`} className="hover:underline">
                                                    {c.phone}
                                                </a>
                                            ) : (
                                                <span className="text-muted-foreground">—</span>
                                            )}
                                        </td>
                                        <td className="hidden px-4 py-3 text-right tabular-nums xl:table-cell">{c._count.properties}</td>
                                        <td className="hidden px-4 py-3 text-right tabular-nums xl:table-cell">{c._count.jobs}</td>
                                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{lastJobLabel(c.lastJobAt)}</td>
                                        <td className="whitespace-nowrap px-4 py-3 text-right">
                                            <Balance c={c} />
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <div className="space-y-2 md:hidden">
                        {customers.map((c) => (
                            <Link key={c.id} href={`/customers/${c.id}`} className="surface-card block p-4">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="truncate font-medium">
                                            {c.name}
                                            {c.status === "ARCHIVED" && <ArchivedTag />}
                                        </p>
                                        <p className="mt-0.5 text-xs text-muted-foreground">{lastJobLabel(c.lastJobAt)}</p>
                                    </div>
                                    <div className="shrink-0 text-sm">
                                        <Balance c={c} />
                                    </div>
                                </div>
                                <div className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
                                    {c.phone && (
                                        <span className="inline-flex items-center gap-1">
                                            <Phone className="h-3 w-3" />
                                            {c.phone}
                                        </span>
                                    )}
                                    <span className="inline-flex items-center gap-1">
                                        <Building className="h-3 w-3" />
                                        {c._count.properties} {c._count.properties === 1 ? "site" : "sites"} · {c._count.jobs}{" "}
                                        {c._count.jobs === 1 ? "job" : "jobs"}
                                    </span>
                                </div>
                            </Link>
                        ))}
                    </div>
                </>
            )}

            {totalPages > 1 && (
                <div className="flex items-center justify-between gap-4">
                    <p className="text-xs text-muted-foreground">
                        Page {page} of {totalPages}
                    </p>
                    <div className="flex gap-2">
                        <button
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                            disabled={page === 1}
                            className="rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            Previous
                        </button>
                        <button
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                            disabled={page >= totalPages}
                            className="rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            Next
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
