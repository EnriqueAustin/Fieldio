"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Download, Eye, Loader2, Search, ShieldCheck, SlidersHorizontal } from "lucide-react";
import api from "../../../../lib/api";
import { csvDate, csvSlug, downloadCsv, type CsvColumn } from "../../../../lib/csv";
import { cn } from "../../../../lib/utils";
import { useAuthStore } from "../../../../store/auth";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Label } from "../../../../components/ui/label";
import { toast } from "../../../../components/ui/use-toast";
import { downloadCertificatePdf, viewCertificatePdf } from "../../../../components/forms/certificate-actions";

interface Certificate {
    id: string;
    number: string | null;
    type: string;
    technician: string;
    customer: { id: string; name: string } | null;
    address: string | null;
    job: { id: string; number: number | null; title: string } | null;
    issuedAt: string;
    status: "VALID" | "VOID";
    voidReason: string | null;
    isCorrection: boolean;
    sentAt: string | null;
}

interface CertificatePage {
    items: Certificate[];
    total: number;
    page: number;
    totalPages: number;
}

const NO_FILTERS = { q: "", type: "", technicianId: "", customer: "", address: "", from: "", to: "", status: "" };
type Filters = typeof NO_FILTERS;

const PAGE_SIZE = 25;
const EXPORT_PAGE = 200;
const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

const day = (iso: string) => format(new Date(iso), "d MMM yyyy");

const fetchPage = (filters: Filters, page: number, limit: number) =>
    api
        .get("/digital-forms/certificates", {
            params: { ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v.trim())), page, limit },
        })
        .then((r) => r.data.data as CertificatePage);

const EXPORT_COLUMNS: CsvColumn<Certificate>[] = [
    { header: "Certificate number", value: (c) => c.number ?? "" },
    { header: "Type", value: (c) => c.type },
    { header: "Date", value: (c) => csvDate(c.issuedAt) },
    { header: "Status", value: (c) => (c.status === "VOID" ? "Void" : "Valid") },
    { header: "Void reason", value: (c) => c.voidReason ?? "" },
    { header: "Correction", value: (c) => (c.isCorrection ? "Yes" : "") },
    { header: "Customer", value: (c) => c.customer?.name ?? "" },
    { header: "Address", value: (c) => c.address ?? "" },
    { header: "Technician", value: (c) => c.technician },
    { header: "Job", value: (c) => c.job?.title ?? "" },
    { header: "Sent to customer", value: (c) => csvDate(c.sentAt) },
];

function Status({ certificate: c }: { certificate: Certificate }) {
    return (
        <div className="space-y-0.5">
            <span
                className={cn(
                    "inline-flex rounded-full px-2 py-0.5 text-xs font-medium",
                    c.status === "VOID" ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"
                )}
            >
                {c.status === "VOID" ? "Void" : "Valid"}
            </span>
            <p className="break-words text-xs text-muted-foreground">
                {c.status === "VOID" ? c.voidReason : c.sentAt ? `Sent ${day(c.sentAt)}` : "Not sent"}
                {c.isCorrection && " · Correction"}
            </p>
        </div>
    );
}

function Actions({ certificate: c }: { certificate: Certificate }) {
    const [saving, setSaving] = useState(false);
    const name = c.number ?? c.type;
    const save = async () => {
        setSaving(true);
        try {
            await downloadCertificatePdf(c.id, `${csvSlug(name)}.pdf`);
        } catch {
            toast({ title: "Couldn't download the certificate", description: "Please try again.", variant: "destructive" });
        } finally {
            setSaving(false);
        }
    };
    return (
        <div className="flex gap-1">
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => viewCertificatePdf(c.id)} aria-label={`Open ${name}`}>
                <Eye className="h-4 w-4" /> Open
            </Button>
            <Button variant="ghost" size="sm" onClick={save} disabled={saving} aria-label={`Download ${name}`}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            </Button>
        </div>
    );
}

const JobLink = ({ job }: { job: Certificate["job"] }) =>
    job && (
        <Link href={`/jobs/${job.id}`} className="break-words text-xs text-blue-600 hover:underline">
            {job.title}
        </Link>
    );

export default function CocRegisterPage() {
    const role = useAuthStore((s) => s.user?.role);
    const allowed = role === "ADMIN" || role === "OFFICE";
    const [filters, setFilters] = useState<Filters>(NO_FILTERS);
    const [applied, setApplied] = useState<Filters>(NO_FILTERS);
    const [page, setPage] = useState(1);
    const [showFilters, setShowFilters] = useState(false);
    const [exporting, setExporting] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => {
            setApplied(filters);
            setPage(1);
        }, 300);
        return () => clearTimeout(timer);
    }, [filters]);

    const { data, isLoading, isError, isFetching } = useQuery({
        queryKey: ["coc-register", applied, page],
        queryFn: () => fetchPage(applied, page, PAGE_SIZE),
        placeholderData: keepPreviousData,
        enabled: allowed,
    });
    const { data: options } = useQuery({
        queryKey: ["coc-register-filters"],
        queryFn: () =>
            api
                .get("/digital-forms/certificates/filters")
                .then((r) => r.data.data as Record<"types" | "technicians", Array<{ id: string; name: string }>>),
        enabled: allowed,
    });

    if (role && !allowed) {
        return (
            <div className="surface-card p-8 text-center text-sm text-muted-foreground">
                The CoC register is for the owner and the office.
            </div>
        );
    }

    const set = (key: keyof Filters) => (e: { target: { value: string } }) =>
        setFilters((f) => ({ ...f, [key]: e.target.value }));
    const activeCount = Object.entries(filters).filter(([k, v]) => k !== "q" && v.trim()).length;
    const filtered = Object.values(applied).some((v) => v.trim());

    const exportAll = async () => {
        setExporting(true);
        try {
            const all: Certificate[] = [];
            for (let p = 1, pages = 1; p <= pages; p++) {
                const res = await fetchPage(applied, p, EXPORT_PAGE);
                all.push(...res.items);
                pages = res.totalPages;
            }
            downloadCsv(`coc-register-${format(new Date(), "yyyy-MM-dd")}.csv`, EXPORT_COLUMNS, all);
        } catch {
            toast({ title: "Could not export the register", description: "Please try again.", variant: "destructive" });
        } finally {
            setExporting(false);
        }
    };

    const items = data?.items ?? [];
    const total = data?.total ?? 0;

    return (
        <div className="space-y-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                    <h1 className="page-title flex items-center gap-2">
                        <ShieldCheck className="h-7 w-7 text-primary" />
                        CoC register
                    </h1>
                    <p className="page-subtitle">Every certificate your team has issued, across all jobs.</p>
                </div>
                <Button variant="outline" className="gap-2 self-start md:self-auto" onClick={exportAll} disabled={exporting || total === 0}>
                    {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {filtered ? "Export matches" : "Export all"}
                </Button>
            </div>

            <div className="surface-card space-y-3 p-4">
                <div className="flex gap-2">
                    <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            className="pl-9"
                            aria-label="Search certificates"
                            placeholder="Number, customer, address…"
                            value={filters.q}
                            onChange={set("q")}
                        />
                    </div>
                    <Button
                        variant="outline"
                        className="shrink-0 gap-2 lg:hidden"
                        aria-expanded={showFilters}
                        aria-controls="coc-filters"
                        onClick={() => setShowFilters((v) => !v)}
                    >
                        <SlidersHorizontal className="h-4 w-4" />
                        Filters{activeCount > 0 && ` (${activeCount})`}
                    </Button>
                </div>
                <div
                    id="coc-filters"
                    className={cn("grid-cols-1 gap-3 sm:grid-cols-2 lg:grid lg:grid-cols-4", showFilters ? "grid" : "hidden")}
                >
                    <div className="space-y-1">
                        <Label htmlFor="coc-type">Type</Label>
                        <select id="coc-type" className={SELECT} value={filters.type} onChange={set("type")}>
                            <option value="">All types</option>
                            {(options?.types ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="coc-tech">Technician</Label>
                        <select id="coc-tech" className={SELECT} value={filters.technicianId} onChange={set("technicianId")}>
                            <option value="">All technicians</option>
                            {(options?.technicians ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="coc-customer">Customer</Label>
                        <Input id="coc-customer" value={filters.customer} onChange={set("customer")} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="coc-address">Address</Label>
                        <Input id="coc-address" value={filters.address} onChange={set("address")} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="coc-from">From</Label>
                        <Input id="coc-from" type="date" max={filters.to || undefined} value={filters.from} onChange={set("from")} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="coc-to">To</Label>
                        <Input id="coc-to" type="date" min={filters.from || undefined} value={filters.to} onChange={set("to")} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="coc-status">Status</Label>
                        <select id="coc-status" className={SELECT} value={filters.status} onChange={set("status")}>
                            <option value="">Valid and void</option>
                            <option value="VALID">Valid</option>
                            <option value="VOID">Void</option>
                        </select>
                    </div>
                    <div className="flex items-end">
                        <Button variant="ghost" disabled={activeCount === 0 && !filters.q} onClick={() => setFilters(NO_FILTERS)}>
                            Clear filters
                        </Button>
                    </div>
                </div>
            </div>

            <div className="surface-card overflow-hidden" aria-busy={isFetching}>
                {isLoading ? (
                    <div className="flex justify-center py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
                ) : isError ? (
                    <p className="px-5 py-12 text-center text-sm text-rose-600">Couldn&apos;t load the register. Refresh to try again.</p>
                ) : items.length === 0 ? (
                    <p className="px-5 py-12 text-center text-sm text-muted-foreground">
                        {filtered ? "No certificates match these filters." : "No certificates yet. They appear here once a technician submits one on a job."}
                    </p>
                ) : (
                    <>
                        <ul className="divide-y divide-border/60 lg:hidden">
                            {items.map((c) => (
                                <li key={c.id} className="space-y-2 p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="break-words text-sm font-semibold">{c.number ?? "No number"}</p>
                                            <p className="break-words text-xs text-muted-foreground">{c.type}</p>
                                        </div>
                                        <span className="shrink-0 text-xs text-muted-foreground">{day(c.issuedAt)}</span>
                                    </div>
                                    <div className="text-sm">
                                        <p className="break-words font-medium">{c.customer?.name ?? "No customer"}</p>
                                        {c.address && <p className="break-words text-muted-foreground">{c.address}</p>}
                                        <p className="text-muted-foreground">{c.technician}</p>
                                        <JobLink job={c.job} />
                                    </div>
                                    <div className="flex items-end justify-between gap-3">
                                        <Status certificate={c} />
                                        <Actions certificate={c} />
                                    </div>
                                </li>
                            ))}
                        </ul>
                        <table className="hidden w-full text-left text-sm lg:table">
                            <thead className="bg-slate-50 text-xs text-muted-foreground">
                                <tr>
                                    {["Certificate", "Customer and address", "Technician", "Date", "Status"].map((h) => (
                                        <th key={h} className="px-4 py-3 font-medium">{h}</th>
                                    ))}
                                    <th className="px-4 py-3"><span className="sr-only">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                                {items.map((c) => (
                                    <tr key={c.id} className="align-top">
                                        <td className="px-4 py-3">
                                            <p className="font-medium">{c.number ?? "No number"}</p>
                                            <p className="text-xs text-muted-foreground">{c.type}</p>
                                        </td>
                                        <td className="px-4 py-3">
                                            <p>{c.customer?.name ?? "No customer"}</p>
                                            {c.address && <p className="text-xs text-muted-foreground">{c.address}</p>}
                                            <JobLink job={c.job} />
                                        </td>
                                        <td className="px-4 py-3">{c.technician}</td>
                                        <td className="whitespace-nowrap px-4 py-3">{day(c.issuedAt)}</td>
                                        <td className="max-w-[14rem] px-4 py-3"><Status certificate={c} /></td>
                                        <td className="px-4 py-3"><Actions certificate={c} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </>
                )}
                {total > 0 && (
                    <div className="flex items-center justify-between gap-3 border-t border-border/60 px-4 py-3 text-sm">
                        <span className="text-muted-foreground">
                            {total} certificate{total !== 1 && "s"}
                            {data!.totalPages > 1 && ` · page ${data!.page} of ${data!.totalPages}`}
                        </span>
                        {data!.totalPages > 1 && (
                            <div className="flex gap-2">
                                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                                <Button variant="outline" size="sm" disabled={page >= data!.totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
