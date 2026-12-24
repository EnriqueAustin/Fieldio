import { format, formatDistanceToNowStrict, isToday, isTomorrow } from "date-fns";
import { clockRanOut } from "../../../lib/offline-mutations";

export interface TechnicianViewProps {
    user: {
        id: string;
        email: string | null;
        role: string;
        companyId: string;
        companyName: string;
    };
    stats: unknown;
}

export interface JobChecklistItem {
    id: string;
    label: string;
    isCompleted: boolean;
    required?: boolean;
    completedAt?: string | null;
}

export interface JobPhoto {
    id: string;
    url: string;
    thumbnailUrl?: string | null;
    caption?: string | null;
    tag?: "BEFORE" | "AFTER" | null;
    markedUpFromId?: string | null;
    createdAt: string;
}

export interface JobNote {
    id: string;
    jobId: string;
    message: string;
    kind?: "internal_note" | "pause_reason" | "quote_request";
    createdAt: string;
    author?: {
        id: string;
        email: string | null;
        // The API already composes this from first + last name; the UI used to
        // ignore it and show the email prefix instead.
        name?: string | null;
        firstName?: string | null;
        lastName?: string | null;
        avatarUrl?: string | null;
    } | null;
}

export interface JobSignature {
    id: string;
    signerName: string;
    signatureDataUrl: string;
    signedAt: string;
}

export interface JobLineItem {
    id: string;
    name: string;
    description?: string | null;
    quantity: number;
    type: "SERVICE" | "MATERIAL" | "LABOR";
    // Optimistic row for a change still waiting to sync.
    pending?: boolean;
}

/** An expense this tech logged, so they can see it saved. */
export interface MyExpense {
    id: string;
    description: string;
    amount: string | number;
    category: string;
    date: string;
    hasReceipt: boolean;
    pending?: boolean;
}

/** Travel vs on-site time for this tech on the job; `running` is the clock ticking now. */
export interface JobTimeSplit {
    travelSeconds: number;
    onSiteSeconds: number;
    running: { type: "TRAVEL" | "WRENCH"; since: string } | null;
    /** The clock ran past the server's limit and was stopped, and nothing was tapped since. */
    stopped?: boolean;
}

// Pricing is intentionally omitted from technician-facing payloads — the API
// strips it for the TECHNICIAN role. Techs select items and quantities only.
export interface PriceBookItem {
    id: string;
    name: string;
    description?: string | null;
    type: "SERVICE" | "MATERIAL" | "LABOR";
    category?: string | null;
    sku?: string | null;
}

export interface TechnicianJob {
    id: string;
    status: "REQUESTED" | "ASSIGNED" | "EN_ROUTE" | "ON_SITE" | "PAUSED" | "COMPLETED" | "CANCELED";
    priority: "LOW" | "MEDIUM" | "HIGH" | "EMERGENCY";
    title: string;
    description?: string | null;
    scheduledStart?: string | null;
    scheduledEnd?: string | null;
    actualStart?: string | null;
    actualEnd?: string | null;
    summaryEmailedAt?: string | null;
    // Set once the job has been invoiced (timestamp only — never an amount) so the
    // closeout tab can show "invoice sent" without exposing pricing to the tech.
    invoicedAt?: string | null;
    // True once the invoice is issued: the office has to void it before items change.
    lineItemsLocked?: boolean;
    // Invoice fully paid (a status only, never an amount).
    invoicePaid?: boolean;
    myExpenses?: MyExpense[];
    timeSplit?: JobTimeSplit | null;
    number?: number | null;
    // Set on van-crew jobs; used to tell whether a live job push is ours.
    vanId?: string | null;
    customer: {
        id: string;
        name: string;
        phone?: string | null;
        email?: string | null;
    };
    property: {
        addressLine1: string;
        addressLine2?: string | null;
        city: string;
        state: string;
        zip: string;
        // Present for located properties — rural plots/farms often aren't geocoded,
        // so these can be null and navigation falls back to the address text.
        geoLat?: number | null;
        geoLng?: number | null;
    };
    checklist: JobChecklistItem[];
    lineItems: JobLineItem[];
    photos: JobPhoto[];
    signatures: JobSignature[];
    notes: JobNote[];
}

// Draft quote line — tech picks price-book item + quantity only; the server prices it.
export interface QuoteDraftItem {
    priceBookItemId?: string;
    name: string;
    quantity: number;
    type: string;
}

export const STATUS_LABELS: Record<TechnicianJob["status"], string> = {
    REQUESTED: "Requested",
    ASSIGNED: "Assigned",
    EN_ROUTE: "En route",
    ON_SITE: "On site",
    PAUSED: "Paused",
    COMPLETED: "Completed",
    CANCELED: "Canceled",
};

export const STATUS_STYLES: Record<TechnicianJob["status"], string> = {
    REQUESTED: "bg-slate-100 text-slate-700",
    ASSIGNED: "bg-blue-100 text-blue-700",
    EN_ROUTE: "bg-violet-100 text-violet-700",
    ON_SITE: "bg-amber-100 text-amber-700",
    PAUSED: "bg-orange-100 text-orange-700",
    COMPLETED: "bg-emerald-100 text-emerald-700",
    CANCELED: "bg-rose-100 text-rose-700",
};

export const JOB_STATUS_FLOW: Record<string, TechnicianJob["status"] | null> = {
    ASSIGNED: "EN_ROUTE",
    EN_ROUTE: "ON_SITE",
    ON_SITE: "COMPLETED",
    PAUSED: "ON_SITE",
};

/**
 * What the customer hears about this step. Null when it would be a guess: with no
 * signal or on a read-only account nothing goes out.
 */
export function customerHint(status: TechnicianJob["status"], { canSend, unsent }: { canSend: boolean; unsent: boolean }): string | null {
    if (status === "PAUSED") return "Paused: your clock is stopped. Tap Resume when you carry on, or “Drive to site” if you have left.";
    if (unsent) return "Saved on this phone. The customer hasn't been told yet, so phone them if they need to know.";
    if (!canSend) return null;
    switch (status) {
        case "ASSIGNED":
            return "“Start route” texts the customer a live tracking link automatically.";
        case "EN_ROUTE":
            return "Customer has the tracking link — they’re notified you’re on the way.";
        case "ON_SITE":
            return "Customer was notified you arrived. Completing sends them a job summary by email and WhatsApp.";
        case "COMPLETED":
            return "Customer was sent the completion summary automatically by email and WhatsApp.";
        default:
            return null;
    }
}

export function getAddress(job: TechnicianJob) {
    return [
        job.property.addressLine1,
        job.property.addressLine2,
        `${job.property.city}, ${job.property.state} ${job.property.zip}`,
    ]
        .filter(Boolean)
        .join(", ");
}

/** Day prefix for a job that is not today — "" for today, "Tomorrow", "Thu 28 Aug".
 *  Without this every upcoming job read as a bare clock time, so a job next week
 *  was indistinguishable from one this afternoon. */
function dayPrefix(date: Date) {
    if (isToday(date)) return "";
    if (isTomorrow(date)) return "Tomorrow ";
    return `${format(date, "EEE d MMM")} `;
}

/** When the tech's own clock on this job last started: the drive while en route, the arrival while on site. */
export function clockStartedAt(job: TechnicianJob): string | null {
    const running = job.timeSplit?.running;
    const expected = job.status === "EN_ROUTE" ? "TRAVEL" : job.status === "ON_SITE" ? "WRENCH" : null;
    return running && running.type === expected && !clockRanOut(running.since) ? running.since : null;
}

/** The job still says "on site" from an earlier day, but the clock has stopped: a new tap starts it again. */
export function clockStopped(job: TechnicianJob): boolean {
    if (job.status !== "ON_SITE" || !job.timeSplit) return false;
    const { running, stopped } = job.timeSplit;
    return running ? clockRanOut(running.since) : Boolean(stopped);
}

export function getJobTiming(job: TechnicianJob) {
    if (job.status === "ON_SITE") {
        const arrived = clockStartedAt(job);
        return arrived ? `On site for ${formatDistanceToNowStrict(new Date(arrived))}` : "On site";
    }
    if (job.scheduledStart) {
        const start = new Date(job.scheduledStart);
        const day = dayPrefix(start);
        if (job.scheduledEnd) {
            return `${day}${format(start, "HH:mm")} - ${format(new Date(job.scheduledEnd), "HH:mm")}`;
        }
        return `${day}${format(start, "HH:mm")}`;
    }
    return "Schedule pending";
}

/** Shorter suburb/city label for job cards. */
export function getLocationLabel(job: TechnicianJob) {
    return [job.property.city, job.property.state].filter(Boolean).join(", ") || "No address";
}

// Priority badge — only surfaced for the two that matter in the field. EMERGENCY
// is loud red; HIGH is amber. LOW/MEDIUM return null (no badge, less noise).
export const PRIORITY_BADGE: Record<
    TechnicianJob["priority"],
    { label: string; className: string } | null
> = {
    LOW: null,
    MEDIUM: null,
    HIGH: { label: "High", className: "bg-amber-100 text-amber-800 ring-1 ring-amber-300" },
    EMERGENCY: {
        label: "Emergency",
        className: "bg-red-600 text-white ring-1 ring-red-700 animate-pulse",
    },
};

export type JobTimeGroup = "overdue" | "today" | "upcoming";

export const JOB_GROUP_ORDER: JobTimeGroup[] = ["overdue", "today", "upcoming"];

export const JOB_GROUP_LABELS: Record<JobTimeGroup, string> = {
    overdue: "Overdue",
    today: "Today",
    upcoming: "Upcoming",
};

/** Bucket a job as Overdue / Today / Upcoming based on scheduledStart vs today.
 *  Overdue = scheduled before today and not yet completed. Unscheduled jobs fall
 *  into Upcoming so they never masquerade as urgent. */
export function getJobTimeGroup(job: TechnicianJob): JobTimeGroup {
    // Work already under way (incl. a multi-day job paused overnight) is today's
    // work, never "Overdue" just because it started on an earlier day.
    if (job.status === "ON_SITE" || job.status === "PAUSED") return "today";
    if (!job.scheduledStart) return "upcoming";
    const scheduled = new Date(job.scheduledStart);
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startTomorrow = new Date(startToday);
    startTomorrow.setDate(startTomorrow.getDate() + 1);
    if (job.status !== "COMPLETED" && scheduled < startToday) return "overdue";
    if (scheduled >= startToday && scheduled < startTomorrow) return "today";
    return "upcoming";
}

/** A job the tech finished today. The feed returns these so the closeout tools
 *  (pay link / summary / after-photos) stay reachable; they live in their own
 *  "Done today" section rather than polluting the active Overdue/Today buckets. */
export function isDoneToday(job: TechnicianJob): boolean {
    if (job.status !== "COMPLETED") return false;
    // The server only returns jobs completed today, but guard on actualEnd when
    // it's present so a stale cache can't park an old completion here.
    if (!job.actualEnd) return true;
    return isToday(new Date(job.actualEnd));
}

/** Group + time-sort the active assigned jobs for the list. Jobs finished today
 *  are excluded here (see getDoneToday) so a completed job never shows as
 *  "Overdue" or "Today" once it's closed out. */
export function groupJobs(jobs: TechnicianJob[]): { group: JobTimeGroup; jobs: TechnicianJob[] }[] {
    const byTime = (a: TechnicianJob, b: TechnicianJob) => {
        const at = a.scheduledStart ? new Date(a.scheduledStart).getTime() : Number.POSITIVE_INFINITY;
        const bt = b.scheduledStart ? new Date(b.scheduledStart).getTime() : Number.POSITIVE_INFINITY;
        return at - bt;
    };
    const active = jobs.filter((job) => !isDoneToday(job));
    return JOB_GROUP_ORDER.map((group) => ({
        group,
        jobs: active.filter((job) => getJobTimeGroup(job) === group).sort(byTime),
    })).filter((section) => section.jobs.length > 0);
}

const isUnderWay = (job: TechnicianJob) => job.status === "ON_SITE" || job.status === "EN_ROUTE";

/**
 * The job the big button on the home screen acts on: work under way first, then
 * today's emergency, then today by time, then whatever comes later. Overdue work
 * is never "next"; it has its own list. Null when nothing else is open.
 */
export function pickNextJob(jobs: TechnicianJob[], now = new Date()): TechnicianJob | null {
    const time = (at: string | null | undefined) => (at ? new Date(at).getTime() : Number.POSITIVE_INFINITY);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();

    const rank = (job: TechnicianJob): number | null => {
        const start = time(job.scheduledStart);
        const forToday = start >= today && start < tomorrow;
        if (job.status === "ON_SITE") return 0;
        if (job.status === "EN_ROUTE") return 1;
        if (job.status === "COMPLETED" || job.status === "CANCELED") return null;
        // An emergency with no time set is for now.
        if (job.priority === "EMERGENCY" && (forToday || !job.scheduledStart)) return 2;
        if (forToday) return 3;
        if (job.status === "PAUSED") return 4;
        return start < today ? null : 5;
    };

    const ranked = jobs.flatMap((job) => {
        const r = rank(job);
        return r === null ? [] : [{ job, r }];
    });
    ranked.sort((a, b) => {
        if (a.r !== b.r) return a.r - b.r;
        // A forgotten job can still say "on site": the one he arrived at last is the real one.
        if (isUnderWay(a.job)) return startedAt(b.job) - startedAt(a.job);
        const [at, bt] = [time(a.job.scheduledStart), time(b.job.scheduledStart)];
        return at === bt ? 0 : at - bt;
    });
    return ranked[0]?.job ?? null;
}

const startedAt = (job: TechnicianJob) => new Date(clockStartedAt(job) ?? job.actualStart ?? 0).getTime();

/** Jobs completed today, most recently finished first — for the "Done today"
 *  section where the tech can still send the pay link/summary or add photos. */
export function getDoneToday(jobs: TechnicianJob[]): TechnicianJob[] {
    return jobs
        .filter(isDoneToday)
        .sort((a, b) => {
            const at = a.actualEnd ? new Date(a.actualEnd).getTime() : 0;
            const bt = b.actualEnd ? new Date(b.actualEnd).getTime() : 0;
            return bt - at;
        });
}

/** The single primary status action for a job, or null once completed/canceled.
 *  Shared by the sticky action bar, the up-next hero, and the job header. */
export function getPrimaryAction(
    job: TechnicianJob
): { label: string; nextStatus: TechnicianJob["status"] } | null {
    const next = JOB_STATUS_FLOW[job.status];
    if (!next) return null;
    const label =
        job.status === "ASSIGNED"
            ? "Start route"
            : job.status === "EN_ROUTE"
            ? "Arrive on site"
            : job.status === "PAUSED"
            ? "Resume"
            : "Complete job";
    return { label, nextStatus: next };
}

/** The optional second status action shown under the primary one: on site the
 *  tech can leave for the day (stops the clock, no customer message), or start the
 *  clock again on a job left "on site" from an earlier day; a paused
 *  job may need another drive (starts the travel clock and tells the customer). */
export function getSecondaryAction(
    job: TechnicianJob
): { label: string; nextStatus: TechnicianJob["status"] } | null {
    if (clockStopped(job)) return { label: "Back on site", nextStatus: "ON_SITE" };
    if (job.status === "ON_SITE") return { label: "Pause / leave site for today", nextStatus: "PAUSED" };
    if (job.status === "PAUSED") return { label: "Drive to site", nextStatus: "EN_ROUTE" };
    return null;
}

// ---- Day route (GET /schedule/my-route) ----
// Distances are straight-line and drive times approximate; never priced.
export interface DayRouteLeg {
    distanceKm: number;
    driveMinutes: number;
}

export interface DayRouteStop {
    order: number;
    jobId: string;
    title: string;
    status: string;
    priority: TechnicianJob["priority"];
    customerName: string | null;
    address: string;
    scheduledStart: string | null;
    scheduledEnd: string | null;
    kind: "inProgress" | "fixed" | "flexible";
    noLocation: boolean;
    lat: number | null;
    lng: number | null;
    leg: DayRouteLeg | null;
}

export interface DayRoute {
    date: string;
    techId: string;
    origin: { lat: number; lng: number; source: "lastPing"; at: string } | null;
    stops: DayRouteStop[];
    totals: { stops: number; located: number; distanceKm: number; driveMinutes: number };
    mapsUrl: string | null;
    mapsTruncated: boolean;
    estimate: { approximate: true; avgSpeedKmh: number; legBufferMin: number };
}
