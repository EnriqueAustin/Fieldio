"use client";

import { format, isToday } from "date-fns";
import { MapPin, ChevronRight } from "lucide-react";
import { getLocationLabel, PRIORITY_BADGE, STATUS_LABELS, STATUS_STYLES, type TechnicianJob } from "./types";
import { STATUS_RAIL } from "./field-ui";

interface JobCardProps {
    job: TechnicianJob;
    active?: boolean;
    onSelect: (jobId: string) => void;
}

/** The left time column: clock time for today, day + date otherwise. */
function TimeColumn({ job, active }: { job: TechnicianJob; active: boolean }) {
    const muted = active ? "text-slate-300" : "text-muted-foreground";
    if (job.status === "ON_SITE" || job.status === "PAUSED") {
        return (
            <>
                <span className="text-sm font-bold leading-tight">
                    {job.status === "ON_SITE" ? "On site" : "Paused"}
                </span>
                {job.scheduledStart && (
                    <span className={`text-[11px] ${muted}`}>{format(new Date(job.scheduledStart), "d MMM")}</span>
                )}
            </>
        );
    }
    if (!job.scheduledStart) {
        return <span className={`text-sm font-semibold ${muted}`}>TBC</span>;
    }
    const start = new Date(job.scheduledStart);
    if (isToday(start)) {
        return (
            <>
                <span className="text-base font-bold leading-tight tabular-nums">{format(start, "HH:mm")}</span>
                {job.scheduledEnd && (
                    <span className={`text-[11px] tabular-nums ${muted}`}>
                        {format(new Date(job.scheduledEnd), "HH:mm")}
                    </span>
                )}
            </>
        );
    }
    return (
        <>
            <span className="text-sm font-bold leading-tight">{format(start, "EEE")}</span>
            <span className={`text-[11px] ${muted}`}>{format(start, "d MMM")}</span>
            <span className={`text-[11px] tabular-nums ${muted}`}>{format(start, "HH:mm")}</span>
        </>
    );
}

/** Tappable job row used by the mobile home list and the desktop sidebar:
 *  time column, status colour rail, title, customer, suburb and status. */
export function JobCard({ job, active = false, onSelect }: JobCardProps) {
    const priority = PRIORITY_BADGE[job.priority];
    const emergency = job.priority === "EMERGENCY";

    return (
        <button
            type="button"
            data-testid="job-card"
            onClick={() => onSelect(job.id)}
            className={`relative flex w-full min-h-[44px] items-stretch overflow-hidden rounded-2xl border text-left transition active:scale-[0.99] ${
                active
                    ? "border-slate-900 bg-slate-900 text-white"
                    : emergency
                    ? "border-red-300 bg-red-50 hover:bg-red-100"
                    : "border-border bg-background hover:bg-slate-50"
            }`}
        >
            <span className={`w-1.5 shrink-0 ${STATUS_RAIL[job.status]}`} aria-hidden="true" />
            <div
                className={`flex w-[68px] shrink-0 flex-col items-center justify-center border-r px-1 py-3 text-center ${
                    active ? "border-white/15" : "border-border"
                }`}
            >
                <TimeColumn job={job} active={active} />
            </div>
            <div className="min-w-0 flex-1 px-3 py-3">
                <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 font-semibold leading-snug">{job.title}</span>
                    <ChevronRight
                        className={`mt-0.5 h-4 w-4 shrink-0 ${active ? "text-slate-300" : "text-slate-400"}`}
                    />
                </div>
                <div className={`mt-0.5 truncate text-sm ${active ? "text-slate-200" : "text-muted-foreground"}`}>
                    {job.customer.name}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            active ? "bg-white/15 text-white" : STATUS_STYLES[job.status]
                        }`}
                    >
                        {STATUS_LABELS[job.status]}
                    </span>
                    {priority && (
                        <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                                active ? "bg-white/20 text-white" : priority.className
                            }`}
                        >
                            {priority.label}
                        </span>
                    )}
                    <span
                        className={`inline-flex min-w-0 items-center gap-1 text-xs ${
                            active ? "text-slate-300" : "text-muted-foreground"
                        }`}
                    >
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{getLocationLabel(job)}</span>
                    </span>
                </div>
            </div>
        </button>
    );
}
