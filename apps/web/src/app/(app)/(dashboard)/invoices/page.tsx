"use client";

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import api from "../../../../lib/api";
import { Receipt, Search, AlertCircle, Plus, Loader2, Check, Banknote, FilePlus2, Briefcase, Download, Send } from "lucide-react";
import { useAuthStore } from "../../../../store/auth";
import { ONLINE_ONLY_MUTATION } from "../../../../lib/offline-mutations";
import { StatusPill } from "../../../../components/ui/status-pill";
import { downloadCsv, csvMoney, csvDate, csvSlug, type CsvColumn } from "../../../../lib/csv";
import { toast } from "../../../../components/ui/use-toast";
import { Button } from "../../../../components/ui/button";
import { EftBatchDialog } from "../../../../components/finance/eft-batch-dialog";
import { AgedDebtorsCard } from "../../../../components/invoices/aged-debtors";
import { BulkGenerateInvoicesDialog } from "../../../../components/finance/bulk-generate-invoices-dialog";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "../../../../components/ui/dialog";
import { formatZAR, formatDate } from "../../../../lib/utils";
import { afterDiscount, linesSubtotal, type DiscountTerms } from "../../../../lib/discount";

interface Invoice {
    id: string;
    invoiceNumber: string | null;
    status: string;
    total: string;
    balance: string;
    dueDate: string | null;
    createdAt: string;
    job: { id: string; title: string; customer: { name: string } | null } | null;
}

interface BulkSendResult {
    results: { id: string; invoiceNumber: string | null; issued: boolean; error?: string }[];
    issued: number;
    failed: number;
}

interface UninvoicedJob {
    id: string;
    title: string;
    customer: { id: string; name: string } | null;
    lineItems: { total: string }[];
    discount: DiscountTerms | null;
}

const STATUS_TABS = ["ALL", "DRAFT", "SENT", "PARTIAL", "PAID", "OVERDUE", "VOID"] as const;

export default function InvoicesPage() {
    const LIMIT = 20;
    const [tab, setTab] = useState<(typeof STATUS_TABS)[number]>("ALL");
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [page, setPage] = useState(1);
    const [creating, setCreating] = useState(false);
    const [recordingBatch, setRecordingBatch] = useState(false);
    const [bulkGenerating, setBulkGenerating] = useState(false);
    const [selected, setSelected] = useState<Record<string, boolean>>({});
    const role = useAuthStore((s) => s.user?.role);
    const canSend = role === "ADMIN" || role === "OFFICE";
    const qc = useQueryClient();

    // Debounce the search box so typing doesn't fire a request per keystroke.
    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
        return () => clearTimeout(t);
    }, [search]);

    // Any change of filter or search returns to the first page.
    useEffect(() => {
        setPage(1);
    }, [tab, debouncedSearch]);

    useEffect(() => {
        setSelected({});
    }, [tab, debouncedSearch, page]);

    // Server-side paging + status + search: the list is no longer capped at a
    // client-filtered first page, so invoice 101 is reachable.
    const { data, isLoading } = useQuery({
        queryKey: ["invoices", tab, debouncedSearch, page],
        queryFn: () => {
            const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
            if (tab !== "ALL") params.set("status", tab);
            if (debouncedSearch) params.set("search", debouncedSearch);
            return api.get(`/finance/invoices?${params.toString()}`).then((r) => r.data.data);
        },
        placeholderData: keepPreviousData,
    });

    const invoices: Invoice[] = data?.items ?? [];
    const total: number = data?.total ?? 0;
    const totalPages: number = data?.totalPages ?? 1;
    const totals: { billed: number; outstanding: number; drafts: number } | undefined = data?.totals;
    const selectedIds = invoices.filter((i) => i.status === "DRAFT" && selected[i.id]).map((i) => i.id);
    const draftsOnPage = invoices.filter((i) => i.status === "DRAFT");

    const bulkSend = useMutation({
        ...ONLINE_ONLY_MUTATION,
        mutationFn: (ids: string[]) =>
            api.post("/finance/invoices/bulk-send", { ids }).then((r) => r.data.data as BulkSendResult),
        onSuccess: (d) => {
            qc.invalidateQueries({ queryKey: ["invoices"] });
            setSelected({});
            const problems = d.results.filter((r) => r.error);
            const parts = [`${d.issued} issued`];
            if (d.failed) parts.push(`${d.failed} not issued`);
            const first = problems[0];
            toast({
                title: parts.join(" · "),
                description: first ? `${first.invoiceNumber ?? "Invoice"}: ${first.error}` : undefined,
                variant: problems.length ? "destructive" : undefined,
            });
        },
        onError: (e: any) =>
            toast({ title: e?.response?.data?.message ?? "Could not send invoices", variant: "destructive" }),
    });

    // Export every invoice matching the current status/search filters — not just
    // the visible page. Loops the paginated endpoint with a high limit, capped.
    const [exporting, setExporting] = useState(false);
    const [exportCount, setExportCount] = useState(0);

    const exportAll = async () => {
        const EXPORT_LIMIT = 200;
        const EXPORT_CAP = 10000;
        setExporting(true);
        setExportCount(0);
        try {
            const all: Invoice[] = [];
            let p = 1;
            let pages = 1;
            do {
                const params = new URLSearchParams({ page: String(p), limit: String(EXPORT_LIMIT) });
                if (tab !== "ALL") params.set("status", tab);
                if (debouncedSearch) params.set("search", debouncedSearch);
                const res = await api.get(`/finance/invoices?${params.toString()}`).then((r) => r.data.data);
                all.push(...((res?.items ?? []) as Invoice[]));
                pages = res?.totalPages ?? 1;
                setExportCount(all.length);
                p++;
            } while (p <= pages && all.length < EXPORT_CAP);

            const cols: CsvColumn<Invoice>[] = [
                { header: "Invoice Number", value: (i) => i.invoiceNumber ?? i.id.slice(0, 8) },
                { header: "Status", value: (i) => i.status },
                { header: "Customer", value: (i) => i.job?.customer?.name ?? "" },
                { header: "Job", value: (i) => i.job?.title ?? "" },
                { header: "Created", value: (i) => csvDate(i.createdAt) },
                { header: "Due Date", value: (i) => csvDate(i.dueDate) },
                { header: "Total", value: (i) => csvMoney(i.total) },
                { header: "Balance", value: (i) => csvMoney(i.balance) },
            ];
            const parts = ["invoices", tab !== "ALL" ? csvSlug(tab) : "", debouncedSearch ? csvSlug(debouncedSearch) : ""].filter(Boolean);
            downloadCsv(`${parts.join("-")}.csv`, cols, all);
        } catch {
            toast({ title: "Failed to export invoices", variant: "destructive" });
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div>
                    <h1 className="page-title">Invoices</h1>
                    <p className="page-subtitle">All customer invoices across your business.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={exportAll}
                        disabled={exporting || total === 0}
                        title="Exports every invoice matching the current filters, across all pages"
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 transition disabled:opacity-50"
                    >
                        <Download className="h-4 w-4" />
                        {exporting ? `Exporting… ${exportCount}` : "Export all matches"}
                    </button>
                    <Link
                        href="/invoices/overdue"
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 transition"
                    >
                        <AlertCircle className="h-4 w-4 text-rose-500" />
                        Overdue
                    </Link>
                    <button
                        onClick={() => setRecordingBatch(true)}
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 transition"
                    >
                        <Banknote className="h-4 w-4 text-emerald-600" />
                        Record EFT batch
                    </button>
                    <button
                        onClick={() => setBulkGenerating(true)}
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 transition"
                    >
                        <FilePlus2 className="h-4 w-4 text-blue-600" />
                        Generate invoices
                    </button>
                    <button
                        onClick={() => setCreating(true)}
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition"
                    >
                        <Plus className="h-4 w-4" />
                        New invoice
                    </button>
                </div>
            </div>

            <AgedDebtorsCard />

            <div className="flex flex-wrap items-center gap-2">
                {STATUS_TABS.map((s) => (
                    <button
                        key={s}
                        onClick={() => setTab(s)}
                        className={`inline-flex items-center rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                            tab === s
                                ? "bg-slate-900 text-white"
                                : "bg-white border border-border text-muted-foreground hover:bg-slate-50"
                        }`}
                    >
                        {s === "ALL" ? "All" : s.charAt(0) + s.slice(1).toLowerCase()}
                    </button>
                ))}
            </div>

            <div className="surface-card p-3">
                <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search by customer, invoice number or job…"
                        className="w-full rounded-lg border border-border bg-background/60 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]"
                    />
                </div>
            </div>

            {canSend && selectedIds.length > 0 && (
                <div className="surface-card flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-sm">
                        {selectedIds.length} draft{selectedIds.length !== 1 ? "s" : ""} selected
                    </span>
                    <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => setSelected({})} disabled={bulkSend.isPending}>
                            Clear
                        </Button>
                        <Button
                            size="sm"
                            className="gap-1.5"
                            disabled={bulkSend.isPending}
                            onClick={() => bulkSend.mutate(selectedIds)}
                        >
                            {bulkSend.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                            Issue &amp; send
                        </Button>
                    </div>
                </div>
            )}

            {isLoading ? (
                <div className="surface-card h-96 animate-pulse" />
            ) : invoices.length === 0 ? (
                <div className="surface-card flex flex-col items-center text-center py-16 px-6">
                    <div className="h-12 w-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                        <Receipt className="h-5 w-5" />
                    </div>
                    <p className="mt-3 text-sm font-medium">No invoices here</p>
                    <p className="text-xs text-muted-foreground mt-1">
                        Invoices are created from completed jobs.
                    </p>
                </div>
            ) : (
                <div className="surface-card overflow-hidden">
                    <div className="px-5 py-3 border-b border-border/60 bg-slate-50/70 flex items-center justify-between gap-4 text-xs text-muted-foreground">
                        <span className="flex items-center gap-3">
                            {canSend && draftsOnPage.length > 0 && (
                                <input
                                    type="checkbox"
                                    aria-label="Select all drafts on this page"
                                    checked={draftsOnPage.every((i) => selected[i.id])}
                                    onChange={(e) =>
                                        setSelected(
                                            e.target.checked ? Object.fromEntries(draftsOnPage.map((i) => [i.id, true])) : {}
                                        )
                                    }
                                    className="h-4 w-4 rounded border-border"
                                />
                            )}
                            <span>{total} invoice{total !== 1 ? "s" : ""}</span>
                        </span>
                        {totals && (
                            <span className="flex flex-wrap justify-end gap-x-4 gap-y-1">
                                {totals.drafts > 0 && (
                                    <span>
                                        Drafts, not sent:{" "}
                                        <span className="font-semibold text-foreground">{formatZAR(totals.drafts)}</span>
                                    </span>
                                )}
                                <span>
                                    Billed:{" "}
                                    <span className="font-semibold text-foreground">{formatZAR(totals.billed)}</span>
                                </span>
                                <span>
                                    Outstanding:{" "}
                                    <span className={`font-semibold ${totals.outstanding > 0 ? "text-rose-600" : "text-foreground"}`}>
                                        {formatZAR(totals.outstanding)}
                                    </span>
                                </span>
                            </span>
                        )}
                    </div>
                    <div className="divide-y divide-border/60">
                        {invoices.map((inv) => (
                            <div
                                key={inv.id}
                                className="flex items-center gap-4 px-5 py-4 hover:bg-slate-50/70 transition"
                            >
                                {canSend && draftsOnPage.length > 0 && (
                                    <label className="-m-2 flex h-9 w-9 shrink-0 items-center justify-center">
                                        {inv.status === "DRAFT" && (
                                            <input
                                                type="checkbox"
                                                aria-label={`Select ${inv.invoiceNumber ?? "draft invoice"}`}
                                                checked={!!selected[inv.id]}
                                                onChange={(e) => setSelected((s) => ({ ...s, [inv.id]: e.target.checked }))}
                                                className="h-4 w-4 rounded border-border"
                                            />
                                        )}
                                    </label>
                                )}
                                <Link
                                    href={`/invoices/${inv.id}`}
                                    className="flex items-center gap-4 min-w-0 flex-1"
                                >
                                    <div className="h-9 w-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 shrink-0">
                                        <Receipt className="h-4 w-4" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2">
                                            <span className="text-sm font-medium truncate">
                                                {inv.invoiceNumber || inv.id.slice(0, 8)}
                                            </span>
                                            <StatusPill status={inv.status} />
                                        </div>
                                        <div className="text-xs text-muted-foreground truncate">
                                            {inv.job?.customer?.name ?? "Unknown"}
                                            {inv.job?.title ? ` · ${inv.job.title}` : ""} · due {formatDate(inv.dueDate)}
                                        </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <div className="font-semibold text-sm">{formatZAR(Number(inv.total))}</div>
                                        {inv.status !== "DRAFT" && Number(inv.balance) > 0 && (
                                            <div className="text-[10px] text-rose-600">
                                                {formatZAR(Number(inv.balance))} due
                                            </div>
                                        )}
                                    </div>
                                </Link>
                                {inv.job && (
                                    <Link
                                        href={`/jobs/${inv.job.id}`}
                                        title="View job"
                                        className="shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-slate-100 transition"
                                    >
                                        <Briefcase className="h-3.5 w-3.5" />
                                        Job
                                    </Link>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {!isLoading && invoices.length > 0 && totalPages > 1 && (
                <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                        Page {page} of {totalPages}
                    </span>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                            disabled={page <= 1}
                            className="inline-flex items-center rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 transition disabled:opacity-40"
                        >
                            Previous
                        </button>
                        <button
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                            disabled={page >= totalPages}
                            className="inline-flex items-center rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 transition disabled:opacity-40"
                        >
                            Next
                        </button>
                    </div>
                </div>
            )}

            <CreateInvoiceDialog open={creating} onOpenChange={setCreating} />
            <EftBatchDialog open={recordingBatch} onOpenChange={setRecordingBatch} />
            <BulkGenerateInvoicesDialog open={bulkGenerating} onOpenChange={setBulkGenerating} />
        </div>
    );
}

function CreateInvoiceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
    const router = useRouter();
    const qc = useQueryClient();
    const [error, setError] = useState<string | null>(null);

    const { data, isLoading } = useQuery({
        queryKey: ["uninvoiced-jobs"],
        queryFn: () => api.get("/finance/invoices/uninvoiced-jobs").then((r) => r.data.data.jobs ?? []),
        enabled: open,
    });

    const jobs: UninvoicedJob[] = data ?? [];

    const create = useMutation({
        mutationFn: (jobId: string) =>
            api.post(`/finance/jobs/${jobId}/invoice`).then((r) => r.data.data.invoice),
        onSuccess: (invoice: { job?: { id: string }; jobId?: string }) => {
            qc.invalidateQueries({ queryKey: ["invoices"] });
            qc.invalidateQueries({ queryKey: ["uninvoiced-jobs"] });
            onOpenChange(false);
            const jobId = invoice.jobId ?? invoice.job?.id;
            if (jobId) router.push(`/jobs/${jobId}`);
        },
        onError: (e: any) => setError(e?.response?.data?.message ?? "Could not create invoice"),
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>New invoice</DialogTitle>
                    <DialogDescription>
                        Pick a completed job to invoice. Totals and VAT are calculated automatically.
                    </DialogDescription>
                </DialogHeader>

                {isLoading ? (
                    <div className="py-8 flex justify-center text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" />
                    </div>
                ) : jobs.length === 0 ? (
                    <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                        No completed, uninvoiced jobs right now.
                    </div>
                ) : (
                    <div className="divide-y divide-border/60 rounded-lg border border-border">
                        {jobs.map((job) => {
                            const subtotal = afterDiscount(linesSubtotal(job.lineItems.map((li) => li.total)), job.discount);
                            return (
                                <div key={job.id} className="flex items-center justify-between gap-3 px-3 py-3">
                                    <div className="min-w-0">
                                        <div className="text-sm font-medium truncate">{job.title}</div>
                                        <div className="text-xs text-muted-foreground truncate">
                                            {job.customer?.name ?? "Unknown"} · {formatZAR(subtotal)} (excl. VAT)
                                        </div>
                                    </div>
                                    <Button
                                        size="sm"
                                        disabled={create.isPending}
                                        onClick={() => create.mutate(job.id)}
                                        className="gap-1.5 shrink-0"
                                    >
                                        {create.isPending && create.variables === job.id ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                            <Check className="h-3.5 w-3.5" />
                                        )}
                                        Invoice
                                    </Button>
                                </div>
                            );
                        })}
                    </div>
                )}

                {error && <p className="text-sm text-rose-600">{error}</p>}
            </DialogContent>
        </Dialog>
    );
}
