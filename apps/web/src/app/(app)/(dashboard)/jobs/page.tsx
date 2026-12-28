"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import api from "../../../../lib/api";
import { addDays, format, isToday, isTomorrow, startOfWeek } from "date-fns";
import { Avatar, AvatarFallback } from "../../../../components/ui/avatar";
import { StatusPill } from "../../../../components/ui/status-pill";
import {
    Briefcase,
    Plus,
    Search,
    Zap,
    ChevronLeft,
    ChevronRight,
    Download,
    MapPin,
    Truck,
    X,
} from "lucide-react";
import { cn, displayName, isFieldStaff } from "../../../../lib/utils";
import { downloadCsv, csvSlug, type CsvColumn } from "../../../../lib/csv";
import { socket } from "../../../../lib/socket";
import { toast } from "../../../../components/ui/use-toast";
import { JobsBulkBar } from "../../../../components/jobs/jobs-bulk-bar";
import { useAuthStore } from "../../../../store/auth";
import { jobRef } from "../../../../lib/doc-numbers";
import { companyTimeZone } from "../../../../lib/calendar-locale";
import { startOfCompanyDay } from "../../../../lib/company-day";
import { useCompanySettings } from "../../../../components/dashboard/technician/use-company-settings";

interface Person {
    id: string;
    email: string | null;
    firstName?: string | null;
    lastName?: string | null;
}

interface Job {
    id: string;
    number?: number | null;
    title: string;
    status: string;
    priority: string;
    scheduledStart: string | null;
    scheduledEnd?: string | null;
    actualEnd?: string | null;
    customer: { name: string; phone?: string | null };
    property?: { addressLine1: string; city: string } | null;
    tech: Person | null;
    van?: { id: string; name: string } | null;
}

interface JobsResponse {
    items: Job[];
    total: number;
    page: number;
    totalPages: number;
}

// Tabs follow how the office thinks about the work (Jobber/Tradify style), not
// the raw enum. UNSCHEDULED, IN_PROGRESS and TO_INVOICE are server-side views.
const TABS = [
    { value: "ALL", label: "All" },
    { value: "OPEN", label: "Open" },
    { value: "UNSCHEDULED", label: "Unscheduled" },
    { value: "REQUESTED", label: "Requested" },
    { value: "ASSIGNED", label: "Scheduled" },
    { value: "IN_PROGRESS", label: "In progress" },
    { value: "COMPLETED", label: "Completed" },
    { value: "TO_INVOICE", label: "To invoice" },
    { value: "CANCELED", label: "Canceled" },
] as const;
type TabValue = (typeof TABS)[number]["value"];
// Upcoming work reads best in schedule order; history reads newest first.
const SCHEDULE_ORDER_TABS: TabValue[] = ["OPEN", "UNSCHEDULED", "REQUESTED", "ASSIGNED", "IN_PROGRESS"];

const WHEN_OPTIONS = [
    { value: "", label: "Any date" },
    { value: "today", label: "Today" },
    { value: "tomorrow", label: "Tomorrow" },
    { value: "week", label: "This week" },
    { value: "next7", label: "Next 7 days" },
    { value: "past", label: "Before today" },
] as const;
type WhenValue = (typeof WHEN_OPTIONS)[number]["value"];

const LIMIT = 25;

const STATUS_LABEL: Record<string, string> = {
    REQUESTED: "Requested",
    ASSIGNED: "Scheduled",
    EN_ROUTE: "En route",
    ON_SITE: "On site",
    PAUSED: "Paused",
    COMPLETED: "Completed",
    CANCELED: "Cancelled",
};
const PRIORITY_LABEL: Record<string, string> = { EMERGENCY: "Emergency", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const jobNumber = (job: Job) => (job.number ? `J-${String(job.number).padStart(5, "0")}` : "");
const localDate = (iso?: string | null) => (iso ? format(new Date(iso), "yyyy-MM-dd") : "");
const localTime = (iso?: string | null) => (iso ? format(new Date(iso), "HH:mm") : "");

interface Branch {
    id: string;
    name: string;
}

/** Window for a date preset, as ISO strings for the API; `today` is the start of the company's day. */
function whenRange(when: WhenValue, today: Date): { from?: string; to?: string } {
    if (!when) return {};
    switch (when) {
        case "today":
            return { from: today.toISOString(), to: addDays(today, 1).toISOString() };
        case "tomorrow":
            return { from: addDays(today, 1).toISOString(), to: addDays(today, 2).toISOString() };
        case "week": {
            const mon = startOfWeek(today, { weekStartsOn: 1 });
            return { from: mon.toISOString(), to: addDays(mon, 7).toISOString() };
        }
        case "next7":
            return { from: today.toISOString(), to: addDays(today, 7).toISOString() };
        case "past":
            return { to: today.toISOString() };
    }
}

function scheduleLabel(job: Job) {
    if (!job.scheduledStart) return null;
    const start = new Date(job.scheduledStart);
    const day = isToday(start) ? "Today" : isTomorrow(start) ? "Tomorrow" : format(start, "EEE d MMM");
    const end = job.scheduledEnd ? `–${format(new Date(job.scheduledEnd), "HH:mm")}` : "";
    return { day, time: `${format(start, "HH:mm")}${end}` };
}

const isOpen = (status: string) => status !== "COMPLETED" && status !== "CANCELED";

function Assignee({ job, compact = false }: { job: Job; compact?: boolean }) {
    if (job.tech) {
        const name = displayName(job.tech, job.tech.email);
        return (
            <div className="flex min-w-0 items-center gap-2">
                {!compact && (
                    <Avatar className="h-7 w-7">
                        <AvatarFallback className="bg-slate-100 text-[10px] font-medium text-slate-700">
                            {name
                                .split(" ")
                                .map((p) => p[0])
                                .slice(0, 2)
                                .join("")
                                .toUpperCase()}
                        </AvatarFallback>
                    </Avatar>
                )}
                <span className="truncate text-sm">{name}</span>
            </div>
        );
    }
    if (job.van) {
        return (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-sm">
                <Truck className="h-4 w-4 shrink-0 text-slate-500" />
                <span className="truncate">{job.van.name}</span>
            </span>
        );
    }
    return (
        <span
            className={cn(
                "text-xs font-medium",
                isOpen(job.status) ? "rounded-full bg-amber-50 px-2 py-0.5 text-amber-700" : "italic text-slate-400"
            )}
        >
            Unassigned
        </span>
    );
}

function PriorityTag({ priority }: { priority: string }) {
    if (priority !== "EMERGENCY" && priority !== "HIGH") return null;
    return (
        <span
            className={cn(
                "rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                priority === "EMERGENCY" ? "bg-rose-600 text-white" : "bg-amber-100 text-amber-800"
            )}
        >
            {priority === "EMERGENCY" ? "Emergency" : "High"}
        </span>
    );
}

export default function JobsPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const queryClient = useQueryClient();

    const statusParam = searchParams.get("status") ?? "ALL";
    const tab: TabValue = TABS.some((t) => t.value === statusParam) ? (statusParam as TabValue) : "ALL";
    const page = Math.max(1, Number(searchParams.get("page")) || 1);
    const techId = searchParams.get("techId") ?? "";
    const whenParam = searchParams.get("when") ?? "";
    const when: WhenValue = WHEN_OPTIONS.some((o) => o.value === whenParam) ? (whenParam as WhenValue) : "";
    const q = searchParams.get("q") ?? "";
    const { settings } = useCompanySettings();
    const todayStartMs = startOfCompanyDay(new Date(), companyTimeZone(settings?.regional?.timezone)).getTime();

    // Search box is local and pushed to the URL (and the server) after a pause.
    const [queryInput, setQueryInput] = useState(q);
    const [branchId, setBranchId] = useState<string>(
        () =>
            searchParams.get("branchId") ??
            (typeof window !== "undefined" ? localStorage.getItem("branchFilter") ?? "" : "")
    );

    const updateUrl = (patch: Record<string, string | number | undefined>) => {
        const params = new URLSearchParams(searchParams.toString());
        for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === "" || v === "ALL") params.delete(k);
            else params.set(k, String(v));
        }
        if (params.get("page") === "1") params.delete("page");
        const qs = params.toString();
        router.replace(qs ? `/jobs?${qs}` : "/jobs");
    };

    useEffect(() => {
        if (queryInput.trim() === q) return;
        const t = setTimeout(() => updateUrl({ q: queryInput.trim() || undefined, page: 1 }), 300);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [queryInput]);

    const { data: branchesData } = useQuery<Branch[]>({
        queryKey: ["branches"],
        queryFn: () => api.get("/branches").then((r) => r.data.data.branches),
    });
    const branches = branchesData ?? [];

    const { data: techs = [] } = useQuery<(Person & { role: string })[]>({
        queryKey: ["users", "technicians"],
        queryFn: () =>
            api.get("/users").then((r) => (r.data.data.users as any[]).filter(isFieldStaff)),
        retry: false,
    });

    // Filters shared by the list, the tab counts and the export.
    const filterParams = useMemo(
        () => ({
            ...(branchId ? { branchId } : {}),
            ...(techId ? { techId } : {}),
            ...(q ? { q } : {}),
            ...whenRange(when, new Date(todayStartMs)),
        }),
        [branchId, techId, q, when, todayStartMs]
    );
    const listParams = (p: number, limit: number) => ({
        ...filterParams,
        page: p,
        limit,
        ...(tab !== "ALL" ? { status: tab } : {}),
        ...(SCHEDULE_ORDER_TABS.includes(tab) ? { sort: "scheduled" } : {}),
    });

    const { data, isLoading: loading, isFetching } = useQuery<JobsResponse>({
        queryKey: ["jobs", tab, page, filterParams],
        queryFn: () => api.get("/jobs", { params: listParams(page, LIMIT) }).then((res) => res.data.data),
        placeholderData: keepPreviousData,
    });

    const { data: counts } = useQuery<Record<string, number>>({
        queryKey: ["jobs-counts", filterParams],
        queryFn: () => api.get("/jobs/counts", { params: filterParams }).then((r) => r.data.data.counts),
        placeholderData: keepPreviousData,
    });

    const jobs = data?.items ?? [];

    // A tech's status change or a dispatcher's move elsewhere updates this list and its tab counts.
    useEffect(() => {
        const refresh = () => {
            void queryClient.invalidateQueries({ queryKey: ["jobs"] });
            void queryClient.invalidateQueries({ queryKey: ["jobs-counts"] });
        };
        if (!socket.connected) socket.connect();
        socket.on("job:updated", refresh);
        socket.on("job:created", refresh);
        return () => {
            socket.off("job:updated", refresh);
            socket.off("job:created", refresh);
        };
    }, [queryClient]);

    const role = useAuthStore((s) => s.user?.role);
    const canBulk = role === "ADMIN" || role === "OFFICE" || role === "DISPATCHER";
    const [selected, setSelected] = useState<Map<string, string>>(new Map());
    // A new tab, page or filter is a new list; a selection from the old one would act on hidden rows.
    useEffect(() => setSelected(new Map()), [tab, page, filterParams]);
    const toggle = (job: Job) =>
        setSelected((prev) => {
            const next = new Map(prev);
            if (next.has(job.id)) next.delete(job.id);
            else next.set(job.id, job.title);
            return next;
        });
    const allOnPage = jobs.length > 0 && jobs.every((j) => selected.has(j.id));
    const toggleAll = () =>
        setSelected(allOnPage ? new Map() : new Map(jobs.map((j) => [j.id, j.title])));
    const total = data?.total ?? 0;
    const totalPages = Math.max(1, data?.totalPages ?? 1);
    const rangeStart = total === 0 ? 0 : (page - 1) * LIMIT + 1;
    const rangeEnd = Math.min(page * LIMIT, total);
    const hasFilters = Boolean(q || techId || when || branchId);

    const clearFilters = () => {
        setQueryInput("");
        setBranchId("");
        try {
            localStorage.removeItem("branchFilter");
        } catch {
            /* ignore */
        }
        updateUrl({ q: undefined, techId: undefined, when: undefined, branchId: undefined, page: 1 });
    };

    // Export every job matching the current tab + filters, across all pages.
    const [exporting, setExporting] = useState(false);
    const [exportCount, setExportCount] = useState(0);

    const exportAll = async () => {
        const EXPORT_LIMIT = 200;
        const EXPORT_CAP = 10000;
        setExporting(true);
        setExportCount(0);
        try {
            const all: Job[] = [];
            let p = 1;
            let pages = 1;
            do {
                const res = await api
                    .get("/jobs", { params: listParams(p, EXPORT_LIMIT) })
                    .then((r) => r.data.data as JobsResponse);
                all.push(...res.items);
                pages = res.totalPages ?? 1;
                setExportCount(all.length);
                p++;
            } while (p <= pages && all.length < EXPORT_CAP);

            const cols: CsvColumn<Job>[] = [
                { header: "Job #", value: (j) => jobNumber(j) },
                { header: "Title", value: (j) => j.title },
                { header: "Customer", value: (j) => j.customer?.name ?? "" },
                { header: "Phone", value: (j) => j.customer?.phone ?? "" },
                { header: "Address", value: (j) => [j.property?.addressLine1, j.property?.city].filter(Boolean).join(", ") },
                { header: "Status", value: (j) => STATUS_LABEL[j.status] ?? j.status },
                { header: "Priority", value: (j) => PRIORITY_LABEL[j.priority] ?? j.priority },
                { header: "Scheduled date", value: (j) => localDate(j.scheduledStart) },
                { header: "Start", value: (j) => localTime(j.scheduledStart) },
                { header: "End", value: (j) => localTime(j.scheduledEnd) },
                { header: "Technician", value: (j) => (j.tech ? displayName(j.tech, j.tech.email) : j.van?.name ?? "") },
            ];
            const parts = ["jobs", tab !== "ALL" ? csvSlug(tab) : "", when, q ? csvSlug(q) : ""].filter(Boolean);
            downloadCsv(`${parts.join("-")}.csv`, cols, all);
        } catch {
            toast({ title: "Failed to export jobs", variant: "destructive" });
        } finally {
            setExporting(false);
        }
    };

    const selectClass =
        "h-9 rounded-lg border border-border bg-background px-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]";

    return (
        <div className="space-y-5">
            {/* Header */}
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                    <h1 className="page-title">Jobs</h1>
                    <p className="page-subtitle">
                        {counts ? `${counts.ALL ?? 0} jobs` : "All service work"}
                        {counts?.TO_INVOICE ? ` · ${counts.TO_INVOICE} waiting to be invoiced` : ""}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={exportAll}
                        disabled={exporting || total === 0}
                        title="Exports every job matching the current tab and filters"
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium transition hover:bg-slate-50 disabled:opacity-50"
                    >
                        <Download className="h-4 w-4" />
                        {exporting ? `Exporting… ${exportCount}` : "Export"}
                    </button>
                    <Link
                        href="/schedule"
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium transition hover:bg-slate-50"
                    >
                        <Plus className="h-4 w-4" />
                        Schedule job
                    </Link>
                    <Link
                        href="/jobs/quick"
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                    >
                        <Zap className="h-4 w-4" />
                        New job
                    </Link>
                </div>
            </div>

            {/* Tabs with counts */}
            <div className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1 scrollbar-thin" role="tablist">
                {TABS.map((t) => {
                    const active = tab === t.value;
                    const n = counts?.[t.value];
                    return (
                        <button
                            key={t.value}
                            role="tab"
                            aria-selected={active}
                            onClick={() => updateUrl({ status: t.value, page: 1 })}
                            className={cn(
                                "-mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition",
                                active
                                    ? "border-slate-900 text-slate-900"
                                    : "border-transparent text-muted-foreground hover:text-slate-900"
                            )}
                        >
                            {t.label}
                            {n !== undefined && (
                                <span
                                    className={cn(
                                        "rounded-full px-1.5 text-[11px] font-semibold tabular-nums",
                                        t.value === "TO_INVOICE" && n > 0
                                            ? "bg-rose-100 text-rose-700"
                                            : t.value === "UNSCHEDULED" && n > 0
                                            ? "bg-amber-100 text-amber-800"
                                            : active
                                            ? "bg-slate-900 text-white"
                                            : "bg-slate-100 text-slate-600"
                                    )}
                                >
                                    {n}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* Filters */}
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
                <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                        type="search"
                        value={queryInput}
                        onChange={(e) => setQueryInput(e.target.value)}
                        placeholder="Search all jobs by title, customer, phone, address or job #"
                        aria-label="Search jobs"
                        className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]"
                    />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <select
                        aria-label="Technician"
                        value={techId}
                        onChange={(e) => updateUrl({ techId: e.target.value || undefined, page: 1 })}
                        className={selectClass}
                    >
                        <option value="">All technicians</option>
                        <option value="unassigned">Unassigned</option>
                        {techs.map((t) => (
                            <option key={t.id} value={t.id}>
                                {displayName(t, t.email)}
                            </option>
                        ))}
                    </select>
                    <select
                        aria-label="Date"
                        value={when}
                        onChange={(e) => updateUrl({ when: e.target.value || undefined, page: 1 })}
                        className={selectClass}
                    >
                        {WHEN_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                                {o.label}
                            </option>
                        ))}
                    </select>
                    {branches.length > 0 && (
                        <select
                            aria-label="Branch"
                            value={branchId}
                            onChange={(e) => {
                                setBranchId(e.target.value);
                                try {
                                    localStorage.setItem("branchFilter", e.target.value);
                                } catch {
                                    /* ignore */
                                }
                                updateUrl({ branchId: e.target.value || undefined, page: 1 });
                            }}
                            className={selectClass}
                        >
                            <option value="">All branches</option>
                            {branches.map((b) => (
                                <option key={b.id} value={b.id}>
                                    {b.name}
                                </option>
                            ))}
                        </select>
                    )}
                    {hasFilters && (
                        <button
                            onClick={clearFilters}
                            className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-sm font-medium text-muted-foreground hover:bg-slate-100"
                        >
                            <X className="h-4 w-4" />
                            Clear
                        </button>
                    )}
                </div>
            </div>

            {canBulk && (
                <JobsBulkBar
                    selected={[...selected].map(([id, title]) => ({ id, title }))}
                    techs={techs}
                    canInvoice={role === "ADMIN" || role === "OFFICE"}
                    onClear={() => setSelected(new Map())}
                    onDone={(failedIds) =>
                        setSelected((prev) => new Map([...prev].filter(([id]) => failedIds.includes(id))))
                    }
                />
            )}

            <div className={cn("surface-card overflow-hidden transition-opacity", isFetching && !loading && "opacity-70")}>
                {loading ? (
                    <div className="divide-y divide-border/60">
                        {[...Array(6)].map((_, i) => (
                            <div key={i} className="px-5 py-4">
                                <div className="h-5 animate-pulse rounded bg-slate-100" />
                            </div>
                        ))}
                    </div>
                ) : jobs.length === 0 ? (
                    <div className="flex flex-col items-center py-16 text-center">
                        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                            <Briefcase className="h-5 w-5" />
                        </div>
                        <p className="mt-3 text-sm font-medium">
                            {tab === "TO_INVOICE" && !hasFilters ? "Everything is invoiced" : "No jobs match"}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                            {hasFilters ? "Try clearing the filters." : "New jobs will show up here."}
                        </p>
                        {hasFilters && (
                            <button onClick={clearFilters} className="mt-3 text-sm font-medium text-blue-600 hover:text-blue-700">
                                Clear filters
                            </button>
                        )}
                    </div>
                ) : (
                    <>
                        {/* Desktop table */}
                        <table className="hidden w-full md:table">
                            <thead>
                                <tr className="border-b border-border/60 bg-slate-50/50">
                                    {canBulk && (
                                        <th className="w-10 pl-5 pr-0">
                                            <input
                                                type="checkbox"
                                                aria-label="Select all jobs on this page"
                                                checked={allOnPage}
                                                onChange={toggleAll}
                                                className="h-4 w-4 rounded border-slate-300 accent-slate-900"
                                            />
                                        </th>
                                    )}
                                    <Th>Job</Th>
                                    <Th>Customer &amp; site</Th>
                                    <Th>When</Th>
                                    <Th>Assigned to</Th>
                                    <Th>Status</Th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                                {jobs.map((job) => {
                                    const sched = scheduleLabel(job);
                                    return (
                                        <tr
                                            key={job.id}
                                            onClick={() => router.push(`/jobs/${job.id}`)}
                                            className={cn(
                                                "cursor-pointer transition hover:bg-slate-50/70",
                                                selected.has(job.id) && "bg-blue-50/60 hover:bg-blue-50"
                                            )}
                                        >
                                            {canBulk && (
                                                <td className="w-10 pl-5 pr-0" onClick={(e) => e.stopPropagation()}>
                                                    <input
                                                        type="checkbox"
                                                        aria-label={`Select ${job.title}`}
                                                        checked={selected.has(job.id)}
                                                        onChange={() => toggle(job)}
                                                        className="h-4 w-4 rounded border-slate-300 accent-slate-900"
                                                    />
                                                </td>
                                            )}
                                            <td className="max-w-[320px] px-5 py-3">
                                                <div className="flex items-center gap-2">
                                                    <Link
                                                        href={`/jobs/${job.id}`}
                                                        onClick={(e) => e.stopPropagation()}
                                                        className="truncate font-medium text-foreground hover:text-blue-600"
                                                    >
                                                        {job.title}
                                                    </Link>
                                                    <PriorityTag priority={job.priority} />
                                                </div>
                                                <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                                                    {jobRef(job)}
                                                </div>
                                            </td>
                                            <td className="max-w-[260px] px-5 py-3">
                                                <div className="truncate text-sm">{job.customer?.name}</div>
                                                {job.property && (
                                                    <div className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
                                                        <MapPin className="h-3 w-3 shrink-0" />
                                                        <span className="truncate">
                                                            {job.property.addressLine1}, {job.property.city}
                                                        </span>
                                                    </div>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap px-5 py-3 text-sm">
                                                {sched ? (
                                                    <>
                                                        <div className="font-medium">{sched.day}</div>
                                                        <div className="text-xs tabular-nums text-muted-foreground">
                                                            {sched.time}
                                                        </div>
                                                    </>
                                                ) : (
                                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                                        Unscheduled
                                                    </span>
                                                )}
                                            </td>
                                            <td className="max-w-[200px] px-5 py-3">
                                                <Assignee job={job} />
                                            </td>
                                            <td className="px-5 py-3">
                                                <StatusPill status={job.status} />
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>

                        {/* Mobile cards */}
                        <ul className="divide-y divide-border/60 md:hidden">
                            {jobs.map((job) => {
                                const sched = scheduleLabel(job);
                                return (
                                    <li
                                        key={job.id}
                                        className={cn("flex items-stretch", selected.has(job.id) && "bg-blue-50/60")}
                                    >
                                        {canBulk && (
                                            <label className="flex w-11 shrink-0 cursor-pointer items-start justify-center pt-4">
                                                <input
                                                    type="checkbox"
                                                    aria-label={`Select ${job.title}`}
                                                    checked={selected.has(job.id)}
                                                    onChange={() => toggle(job)}
                                                    className="h-5 w-5 rounded border-slate-300 accent-slate-900"
                                                />
                                            </label>
                                        )}
                                        <Link
                                            href={`/jobs/${job.id}`}
                                            className={cn("block min-w-0 flex-1 space-y-1.5 py-3 pr-4 active:bg-slate-50", !canBulk && "pl-4")}
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <span className="font-medium leading-snug">{job.title}</span>
                                                <StatusPill status={job.status} />
                                            </div>
                                            <div className="truncate text-sm text-muted-foreground">
                                                {job.customer?.name}
                                                {job.property ? ` · ${job.property.city}` : ""}
                                            </div>
                                            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                                <span>{sched ? `${sched.day} ${sched.time}` : "Unscheduled"}</span>
                                                <span className="flex min-w-0 items-center gap-2">
                                                    <PriorityTag priority={job.priority} />
                                                    <Assignee job={job} compact />
                                                </span>
                                            </div>
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    </>
                )}

                {/* Pager */}
                {!loading && total > 0 && (
                    <div className="flex items-center justify-between border-t border-border/60 px-5 py-3">
                        <p className="text-xs text-muted-foreground">
                            {rangeStart}–{rangeEnd} of {total}
                        </p>
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => updateUrl({ page: page - 1 })}
                                disabled={page <= 1}
                                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                <ChevronLeft className="h-3.5 w-3.5" /> Prev
                            </button>
                            <span className="text-xs text-muted-foreground">
                                Page {page} of {totalPages}
                            </span>
                            <button
                                onClick={() => updateUrl({ page: page + 1 })}
                                disabled={page >= totalPages}
                                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                Next <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

function Th({ children, className }: { children: React.ReactNode; className?: string }) {
    return (
        <th
            className={cn(
                "px-5 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground",
                className
            )}
        >
            {children}
        </th>
    );
}
