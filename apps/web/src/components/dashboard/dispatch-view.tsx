"use client";

import { useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
    ArrowUpRight,
    Briefcase,
    CalendarClock,
    Inbox,
    MapPin,
    Radio,
    Receipt,
    TriangleAlert,
} from "lucide-react";
import api from "../../lib/api";
import { socket } from "../../lib/socket";
import { QuoteRequestsCard } from "../jobs/quote-requests";
import type { User } from "../../store/auth";
import { cn, displayName, firstNameOf, formatDayMonth, formatTime } from "../../lib/utils";
import { EmptyState, StatCard, StatusPill } from "./shared";
import { CallbacksCard, QuotesWaitingCard, RunningLateCard, TechStatusStrip } from "./today-panels";
import { DepositsToRefundCard } from "./deposits-to-refund-card";
import { GettingStartedCard } from "./getting-started-card";
import { useCompanySettings } from "./technician/use-company-settings";
import { companyTimeZone } from "../../lib/calendar-locale";
import { startOfCompanyDay } from "../../lib/company-day";

const PRIORITY_STYLES: Record<string, string> = {
    EMERGENCY: "bg-rose-50 text-rose-700 ring-rose-200",
    HIGH: "bg-amber-50 text-amber-700 ring-amber-200",
    MEDIUM: "bg-slate-50 text-slate-700 ring-slate-200",
    LOW: "bg-slate-50 text-slate-500 ring-slate-200",
};

const isToday = (value?: string | null) => {
    if (!value) return false;
    const d = new Date(value);
    const now = new Date();
    return (
        d.getDate() === now.getDate() &&
        d.getMonth() === now.getMonth() &&
        d.getFullYear() === now.getFullYear()
    );
};

const timeOf = (value?: string | null) =>
    value
        ? formatTime(value)
        : "Unscheduled";

/**
 * Home screen for the roles that run the day but are not allowed to see company
 * revenue (dispatchers, CSRs). The owner dashboard's analytics endpoints are
 * restricted to ADMIN/OFFICE/ACCOUNTANT, so this view is built only from
 * endpoints these roles can actually call.
 */
export function DispatchView({
    user,
    canInvoice = false,
    viewToggle,
}: {
    user: User;
    // Owner/office can raise invoices from the "Ready to invoice" queue; dispatchers see it read-only.
    canInvoice?: boolean;
    // Today / Business switch for roles that also get the analytics dashboard.
    viewToggle?: ReactNode;
}) {
    // Today's local window, so the board shows today's work, not just the 100
    // most recently touched jobs.
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const dayKey = dayStart.toISOString();

    const showInvoiceQueue = canInvoice || user.role === "DISPATCHER";

    // Status changes and moves arrive over the socket; refetch what the home page derives from jobs.
    const queryClient = useQueryClient();
    useEffect(() => {
        const refresh = () => {
            for (const key of [
                "dispatch-home-today",
                "dispatch-home-jobs",
                "dispatch-home-uninvoiced",
                "dispatch-home-unscheduled",
                "dispatch-home-earlier",
                "dispatch-home-techs",
            ]) {
                void queryClient.invalidateQueries({ queryKey: [key] });
            }
        };
        if (!socket.connected) socket.connect();
        socket.on("job:updated", refresh);
        socket.on("job:created", refresh);
        socket.on("schedule:updated", refresh);
        return () => {
            socket.off("job:updated", refresh);
            socket.off("job:created", refresh);
            socket.off("schedule:updated", refresh);
        };
    }, [queryClient]);

    const { data: todayData } = useQuery({
        queryKey: ["dispatch-home-today", dayKey],
        queryFn: () =>
            api
                .get("/jobs", { params: { limit: 200, from: dayKey, to: dayEnd.toISOString() } })
                .then((r) => r.data.data),
        refetchInterval: 60_000,
    });
    const { data: jobsData } = useQuery({
        queryKey: ["dispatch-home-jobs"],
        queryFn: () => api.get("/jobs?limit=100").then((r) => r.data.data),
        refetchInterval: 60_000,
    });
    const { data: toInvoiceData } = useQuery({
        queryKey: ["dispatch-home-uninvoiced"],
        queryFn: () =>
            api
                .get("/jobs", { params: { status: "COMPLETED", uninvoiced: 1, limit: 50 } })
                .then((r) => r.data.data),
        enabled: showInvoiceQueue,
        refetchInterval: 60_000,
    });
    const { data: unscheduled } = useQuery({
        queryKey: ["dispatch-home-unscheduled"],
        queryFn: () => api.get("/schedule/unscheduled").then((r) => r.data.data.jobs),
        refetchInterval: 60_000,
    });
    const { settings } = useCompanySettings();
    const earlierEnd = startOfCompanyDay(new Date(), companyTimeZone(settings?.regional?.timezone));
    const earlierKey = earlierEnd.toISOString();
    const { data: earlierData } = useQuery({
        queryKey: ["dispatch-home-earlier", earlierKey],
        queryFn: () =>
            api
                .get("/jobs", { params: { status: "OPEN", to: earlierKey, limit: 1 } })
                .then((r) => r.data.data),
        refetchInterval: 60_000,
    });
    const { data: activeTechs } = useQuery({
        queryKey: ["dispatch-home-techs"],
        queryFn: () => api.get("/tracking/active-techs").then((r) => r.data.data.techs),
        refetchInterval: 60_000,
    });
    const { data: bookings } = useQuery({
        queryKey: ["dispatch-home-bookings"],
        queryFn: () => api.get("/bookings").then((r) => r.data.data.bookings),
        refetchInterval: 60_000,
    });

    // Mirrors the /calls route guard; accountants don't work the phones.
    const canCallBack = user.role !== "ACCOUNTANT";

    const jobs: any[] = jobsData?.items ?? [];
    const todaysJobs: any[] = (todayData?.items ?? jobs.filter((j) => isToday(j.scheduledStart))).filter(
        (j: any) => j.status !== "CANCELED"
    );
    const doneToday = todaysJobs.filter((j) => j.status === "COMPLETED").length;
    const toInvoice: any[] = toInvoiceData?.items ?? [];
    const toInvoiceTotal: number = toInvoiceData?.total ?? toInvoice.length;
    const inFlight = jobs.filter((j) => j.status === "EN_ROUTE" || j.status === "ON_SITE");
    const newBookings = (bookings ?? []).filter((b: any) => b.status === "NEW");
    const urgentBookings = newBookings.filter((b: any) => b.urgent).length;
    const waitingHours = newBookings.length
        ? Math.floor((Date.now() - Math.min(...newBookings.map((b: any) => new Date(b.createdAt).getTime()))) / 3_600_000)
        : 0;
    const bookingHint = urgentBookings
        ? `${urgentBookings} emergency, reply now`
        : waitingHours >= 1
        ? `Oldest waiting ${waitingHours >= 48 ? `${Math.floor(waitingHours / 24)} days` : `${waitingHours}h`}`
        : "Requests to confirm";
    const awaitingTech = (unscheduled ?? []).filter((j: any) => !j.techId && !j.vanId);
    const earlierNotDone: number | undefined = earlierData?.total;
    const emergencies = jobs.filter(
        (j) => j.priority === "EMERGENCY" && j.status !== "COMPLETED" && j.status !== "CANCELED"
    );

    return (
        <div className="space-y-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                    <h1 className="page-title">Good day, {firstNameOf(user)}</h1>
                    <p className="page-subtitle">
                        Today&apos;s board — who is out, what is waiting.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {viewToggle}
                    <Link
                        href="/jobs/quick"
                        className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 text-sm font-medium transition hover:bg-slate-50"
                    >
                        New job
                    </Link>
                    <Link
                        href="/schedule"
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                    >
                        Open dispatch
                    </Link>
                </div>
            </div>

            <GettingStartedCard />

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <Link href="/schedule">
                    <StatCard
                        label="Scheduled today"
                        value={todayData || jobsData ? String(todaysJobs.length) : "–"}
                        sub={`${doneToday} done · ${inFlight.length} out on jobs now`}
                        icon={CalendarClock}
                        accent="bg-blue-50 text-blue-600"
                    />
                </Link>
                <Link href="/schedule">
                    <StatCard
                        label="Unassigned"
                        value={unscheduled ? String(awaitingTech.length) : "–"}
                        sub="Waiting for a technician"
                        icon={Briefcase}
                        accent="bg-amber-50 text-amber-600"
                    />
                </Link>
                {showInvoiceQueue ? (
                    <a href="#ready-to-invoice">
                        <StatCard
                            label="Ready to invoice"
                            value={toInvoiceData ? String(toInvoiceTotal) : "–"}
                            sub="Completed, not billed yet"
                            icon={Receipt}
                            accent={toInvoiceTotal ? "bg-rose-50 text-rose-600" : "bg-slate-50 text-slate-500"}
                        />
                    </a>
                ) : (
                    <StatCard
                        label="Technicians out"
                        value={activeTechs ? String(activeTechs.length) : "–"}
                        sub="Currently on the road"
                        icon={Radio}
                        accent="bg-violet-50 text-violet-600"
                    />
                )}
                <Link href="/bookings">
                    <StatCard
                        label="New bookings"
                        value={bookings ? String(newBookings.length) : "–"}
                        sub={bookingHint}
                        icon={Inbox}
                        accent={urgentBookings || waitingHours >= 1 ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-600"}
                    />
                </Link>
            </div>

            <TechStatusStrip techs={activeTechs ?? []} todaysJobs={todaysJobs} liveJobs={inFlight} />

            {emergencies.length > 0 && (
                <div className="surface-card border-rose-200 bg-rose-50/60 p-5">
                    <div className="flex items-center gap-2 text-rose-700">
                        <TriangleAlert className="h-4 w-4" />
                        <h3 className="font-semibold">
                            {emergencies.length} emergency job{emergencies.length > 1 ? "s" : ""} open
                        </h3>
                    </div>
                    <div className="mt-3 space-y-1">
                        {emergencies.slice(0, 4).map((job) => (
                            <Link
                                key={job.id}
                                href={`/jobs/${job.id}`}
                                className="flex items-center justify-between rounded-lg bg-white/70 px-3 py-2 text-sm transition hover:bg-white"
                            >
                                <span className="truncate font-medium">{job.title}</span>
                                <span className="ml-3 shrink-0 text-xs text-muted-foreground">
                                    {job.customer?.name ?? "—"}
                                </span>
                            </Link>
                        ))}
                    </div>
                </div>
            )}

            <div className="grid gap-6 lg:grid-cols-7">
                <div className="surface-card overflow-hidden lg:col-span-4">
                    <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
                        <div>
                            <h3 className="font-semibold">Today&apos;s run</h3>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                                {todaysJobs.length
                                    ? `${doneToday} of ${todaysJobs.length} done, earliest first`
                                    : "Jobs scheduled for today, earliest first"}
                            </p>
                            {todaysJobs.length > 0 && (
                                <div className="mt-2 h-1.5 w-40 overflow-hidden rounded-full bg-slate-100">
                                    <div
                                        className="h-full rounded-full bg-emerald-500"
                                        style={{ width: `${Math.round((doneToday / todaysJobs.length) * 100)}%` }}
                                    />
                                </div>
                            )}
                        </div>
                        <Link
                            href="/schedule"
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                        >
                            Schedule <ArrowUpRight className="h-3 w-3" />
                        </Link>
                    </div>
                    <div className="max-h-[480px] divide-y divide-border/60 overflow-y-auto">
                        {todaysJobs.length === 0 ? (
                            <EmptyState
                                icon={CalendarClock}
                                title="Nothing booked today"
                                hint="Jobs scheduled for today will show up here."
                            />
                        ) : (
                            todaysJobs
                                .slice()
                                .sort((a, b) =>
                                    String(a.scheduledStart).localeCompare(String(b.scheduledStart))
                                )
                                .map((job) => (
                                    <Link
                                        key={job.id}
                                        href={`/jobs/${job.id}`}
                                        className="flex items-center gap-4 px-6 py-3.5 transition hover:bg-slate-50/70"
                                    >
                                        <span className="w-12 shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                                            {timeOf(job.scheduledStart)}
                                        </span>
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-sm font-medium">{job.title}</p>
                                            <p className="truncate text-xs text-muted-foreground">
                                                {job.customer?.name ?? "—"} ·{" "}
                                                {job.tech ? displayName(job.tech) : "Unassigned"}
                                            </p>
                                        </div>
                                        <StatusPill status={job.status} />
                                    </Link>
                                ))
                        )}
                    </div>
                </div>

                <div className="surface-card overflow-hidden lg:col-span-3">
                    <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
                        <div>
                            <h3 className="font-semibold">Waiting to assign</h3>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                                No technician on these yet
                            </p>
                        </div>
                        <Link
                            href="/schedule"
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                        >
                            Assign <ArrowUpRight className="h-3 w-3" />
                        </Link>
                    </div>
                    <div className="divide-y divide-border/60">
                        {!unscheduled ? (
                            <div className="h-32 animate-pulse bg-slate-50" />
                        ) : awaitingTech.length === 0 ? (
                            <EmptyState
                                icon={Briefcase}
                                title="Board is clear"
                                hint="Every job has a technician assigned."
                            />
                        ) : (
                            awaitingTech.slice(0, 8).map((job: any) => (
                                <Link
                                    key={job.id}
                                    href={`/jobs/${job.id}`}
                                    className="block px-6 py-3 transition hover:bg-slate-50/70"
                                >
                                    <div className="flex items-center justify-between gap-3">
                                        <p className="truncate text-sm font-medium">{job.title}</p>
                                        <span
                                            className={cn(
                                                "status-pill shrink-0",
                                                PRIORITY_STYLES[job.priority] ?? PRIORITY_STYLES.MEDIUM
                                            )}
                                        >
                                            {job.priority}
                                        </span>
                                    </div>
                                    <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
                                        <MapPin className="h-3 w-3 shrink-0" />
                                        {job.address ?? job.customerName}
                                    </p>
                                </Link>
                            ))
                        )}
                    </div>
                </div>
            </div>

            <QuoteRequestsCard />

            {canInvoice && <DepositsToRefundCard />}

            <RunningLateCard
                jobs={[...todaysJobs, ...jobs]}
                loading={!todayData && !jobsData}
                earlierNotDone={earlierNotDone}
                earlierHref="/jobs?status=OPEN&when=past"
            />

            <div className={cn("grid gap-6", canCallBack && "xl:grid-cols-2")}>
                {canCallBack && <CallbacksCard />}
                <QuotesWaitingCard />
            </div>

            {showInvoiceQueue && (
                <div id="ready-to-invoice" className="surface-card scroll-mt-24 overflow-hidden">
                    <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
                        <div>
                            <h3 className="font-semibold">Ready to invoice</h3>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                                Completed jobs with no invoice yet, most recent first
                            </p>
                        </div>
                        <Link
                            href={canInvoice ? "/invoices" : "/jobs?status=COMPLETED"}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                        >
                            {canInvoice ? "Invoices" : "Completed jobs"} <ArrowUpRight className="h-3 w-3" />
                        </Link>
                    </div>
                    {toInvoice.length === 0 ? (
                        <EmptyState icon={Receipt} title="All billed" hint="Every completed job has an invoice." />
                    ) : (
                        <div className="grid divide-y divide-border/60 md:grid-cols-2 md:divide-x md:divide-y-0">
                            {[0, 1].map((col) => (
                                <div key={col} className="divide-y divide-border/60">
                                    {toInvoice
                                        .slice(0, 10)
                                        .filter((_, i) => i % 2 === col)
                                        .map((job) => (
                                            <Link
                                                key={job.id}
                                                href={`/jobs/${job.id}`}
                                                className="flex items-center gap-3 px-6 py-3 transition hover:bg-slate-50/70"
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <p className="truncate text-sm font-medium">{job.title}</p>
                                                    <p className="truncate text-xs text-muted-foreground">
                                                        {job.customer?.name ?? "—"} ·{" "}
                                                        {job.tech ? displayName(job.tech) : "No tech"}
                                                        {job.actualEnd
                                                            ? ` · done ${formatDayMonth(job.actualEnd)}`
                                                            : ""}
                                                    </p>
                                                </div>
                                                <span className="shrink-0 text-xs font-semibold text-blue-600">
                                                    {canInvoice ? "Invoice →" : "Open →"}
                                                </span>
                                            </Link>
                                        ))}
                                </div>
                            ))}
                        </div>
                    )}
                    {toInvoiceTotal > 10 && (
                        <div className="border-t border-border/60 px-6 py-3 text-xs text-muted-foreground">
                            Showing 10 of {toInvoiceTotal}.
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
