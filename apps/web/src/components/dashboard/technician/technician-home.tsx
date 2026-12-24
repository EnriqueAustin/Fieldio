"use client";

import { useState } from "react";
import { format } from "date-fns";
import { MapPin, Clock, ChevronDown, ChevronRight, AlertTriangle } from "lucide-react";
import { JobCard } from "./job-card";
import {
    getAddress,
    getDoneToday,
    getJobTiming,
    getPrimaryAction,
    getSecondaryAction,
    groupJobs,
    JOB_GROUP_LABELS,
    PRIORITY_BADGE,
    type JobTimeGroup,
    type TechnicianJob,
} from "./types";
import type { useJobProgress } from "./use-job-progress";
import { useJobForms } from "./use-forms";
import { TodaysRouteCard } from "./todays-route-card";
import { DoneTodaySection } from "./done-today-section";
import { PushOptIn } from "./push-opt-in";
import { QuickActions, StatusStepper } from "./field-ui";
import type { JobDetailTab } from "./job-detail";
import { PauseReasonSheet } from "./pause-reason-sheet";

interface TechnicianHomeProps {
    name: string;
    jobs: TechnicianJob[];
    /** Null when only overdue or finished jobs are left. */
    nextJob: TechnicianJob | null;
    onOpenJob: (jobId: string, tab?: JobDetailTab) => void;
    statusMutation: ReturnType<typeof useJobProgress>["statusMutation"];
    canCompleteNext: boolean;
}

// Long buckets open on a short preview so the screen leads with today's work,
// not a wall of stale or next-week jobs.
const PREVIEW: Record<JobTimeGroup, number> = { overdue: 3, today: Infinity, upcoming: 3 };

/** Mobile field home: greeting + day-at-a-glance, the "Up next" card with
 *  progress, quick actions and the one status button, today's route, then the
 *  jobs grouped Overdue / Today / Upcoming as a time-first list. */
export function TechnicianHome({
    name,
    jobs,
    nextJob,
    onOpenJob,
    statusMutation,
    canCompleteNext,
}: TechnicianHomeProps) {
    // The hero already shows this job in full, directly above the list.
    const sections = groupJobs(jobs.filter((job) => job.id !== nextJob?.id));
    const allSections = groupJobs(jobs);
    const countOf = (group: JobTimeGroup) => allSections.find((s) => s.group === group)?.jobs.length ?? 0;
    const todayCount = countOf("today");
    const overdueCount = countOf("overdue");
    const doneCount = getDoneToday(jobs).length;

    const [expanded, setExpanded] = useState<Partial<Record<JobTimeGroup, boolean>>>({});

    return (
        <div className="space-y-5 pb-4">
            {/* Greeting + day at a glance */}
            <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-3">
                    <h2 className="text-xl font-bold tracking-tight">Hi {name}</h2>
                    <span className="text-sm text-muted-foreground">{format(new Date(), "EEE, d MMM")}</span>
                </div>
                <div className="grid grid-cols-3 gap-2" data-testid="day-summary">
                    <div className="rounded-xl bg-blue-50 px-3 py-2">
                        <div className="text-lg font-bold leading-none text-blue-700">{todayCount}</div>
                        <div className="mt-1 text-[11px] font-medium text-blue-700/80">Left today</div>
                    </div>
                    <div className="rounded-xl bg-emerald-50 px-3 py-2">
                        <div className="text-lg font-bold leading-none text-emerald-700">{doneCount}</div>
                        <div className="mt-1 text-[11px] font-medium text-emerald-700/80">Done</div>
                    </div>
                    <div className={`rounded-xl px-3 py-2 ${overdueCount ? "bg-red-50" : "bg-slate-50"}`}>
                        <div
                            className={`text-lg font-bold leading-none ${
                                overdueCount ? "text-red-700" : "text-slate-500"
                            }`}
                        >
                            {overdueCount}
                        </div>
                        <div
                            className={`mt-1 text-[11px] font-medium ${
                                overdueCount ? "text-red-700/80" : "text-slate-500"
                            }`}
                        >
                            Overdue
                        </div>
                    </div>
                </div>
            </div>

            {/* Opt-in for phone alerts (hides itself when not applicable) */}
            <PushOptIn />

            {nextJob ? (
                <UpNextCard
                    job={nextJob}
                    canComplete={canCompleteNext}
                    onOpenJob={onOpenJob}
                    statusMutation={statusMutation}
                />
            ) : (
                <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
                    {overdueCount > 0
                        ? "Nothing else planned. The jobs below are from earlier days and still open."
                        : "Nothing else planned."}
                </p>
            )}

            {/* Suggested visiting order for today (renders nothing without stops) */}
            <TodaysRouteCard jobs={jobs} onOpenJob={onOpenJob} />

            {/* Grouped, time-first job list */}
            {sections.map(({ group, jobs: groupJobsList }) => {
                const limit = PREVIEW[group];
                const collapsed = !expanded[group] && groupJobsList.length > limit;
                const visible = collapsed ? groupJobsList.slice(0, limit) : groupJobsList;
                const hiddenCount = groupJobsList.length - visible.length;

                return (
                    <div key={group} className="space-y-2">
                        <div className="flex items-center gap-2 px-1">
                            <span
                                className={`text-xs font-bold uppercase tracking-wide ${
                                    group === "overdue" ? "text-red-600" : "text-muted-foreground"
                                }`}
                            >
                                {JOB_GROUP_LABELS[group]}
                            </span>
                            <span
                                className={`rounded-full px-1.5 text-[11px] font-semibold ${
                                    group === "overdue" ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"
                                }`}
                            >
                                {groupJobsList.length}
                            </span>
                        </div>
                        <div className="space-y-2">
                            {visible.map((job) => (
                                <JobCard key={job.id} job={job} onSelect={onOpenJob} />
                            ))}
                        </div>
                        {groupJobsList.length > limit && (
                            <button
                                type="button"
                                onClick={() => setExpanded((prev) => ({ ...prev, [group]: !prev[group] }))}
                                className="flex min-h-[44px] w-full items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 text-sm font-semibold text-muted-foreground active:scale-[0.99]"
                            >
                                {collapsed ? `Show ${hiddenCount} more` : "Show less"}
                                <ChevronDown
                                    className={`h-4 w-4 transition-transform ${collapsed ? "" : "rotate-180"}`}
                                />
                            </button>
                        )}
                    </div>
                );
            })}

            {/* Finished today: collapsed, so the tech can reopen a job to send the
                pay link/summary or add after-photos without it crowding the list. */}
            <DoneTodaySection jobs={jobs} onOpenJob={onOpenJob} />
        </div>
    );
}

/** The next job in full: progress, quick actions and the one status button. */
function UpNextCard({
    job,
    canComplete,
    onOpenJob,
    statusMutation,
}: {
    job: TechnicianJob;
    canComplete: boolean;
    onOpenJob: TechnicianHomeProps["onOpenJob"];
    statusMutation: TechnicianHomeProps["statusMutation"];
}) {
    const [pauseOpen, setPauseOpen] = useState(false);

    // Keep the hero "Complete job" gate consistent with the job screen: a required
    // compliance form blocks completion too. Cached, so no duplicate fetch.
    const { requiredPending: formsPending } = useJobForms(job.id);
    const primary = getPrimaryAction(job);
    const secondary = getSecondaryAction(job);
    const completeBlocked =
        primary?.nextStatus === "COMPLETED" && (!canComplete || formsPending);
    // Send the tech to whatever is actually blocking: the forms live on Work,
    // the checklist summary + signature on Done.
    const blockedTab: JobDetailTab = canComplete && formsPending ? "work" : "closeout";
    const priority = PRIORITY_BADGE[job.priority];

    return (
        <>
            <section className="overflow-hidden rounded-2xl border bg-card shadow-sm">
                <button
                    type="button"
                    onClick={() => onOpenJob(job.id)}
                    className="block w-full space-y-3 p-4 pb-3 text-left active:bg-slate-50"
                >
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-blue-600">Up next</span>
                        <span className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground">
                            Open job
                            <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                    </div>
                    <div>
                        {priority && (
                            <span
                                className={`mb-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${priority.className}`}
                            >
                                {priority.label}
                            </span>
                        )}
                        <div className="text-lg font-semibold leading-snug">{job.title}</div>
                        <div className="text-sm text-muted-foreground">{job.customer.name}</div>
                    </div>
                    <div className="space-y-1 text-sm text-muted-foreground">
                        <div className="flex items-center gap-2">
                            <Clock className="h-4 w-4 shrink-0" />
                            <span>{getJobTiming(job)}</span>
                        </div>
                        <div className="flex items-start gap-2">
                            <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>{getAddress(job)}</span>
                        </div>
                    </div>
                    <StatusStepper status={job.status} />
                </button>

                <div className="space-y-3 border-t bg-slate-50/60 p-4">
                    <QuickActions job={job} />

                    {primary &&
                        (completeBlocked ? (
                            <div className="space-y-1.5">
                                <button
                                    type="button"
                                    onClick={() => onOpenJob(job.id, blockedTab)}
                                    className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-semibold text-primary-foreground transition active:scale-[0.99]"
                                >
                                    Finish closeout
                                    <ChevronRight className="h-4 w-4" />
                                </button>
                                <p className="flex items-center justify-center gap-1.5 text-center text-xs text-amber-700">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                    {blockedTab === "work"
                                        ? "A required form is still open."
                                        : "Checklist and customer signature needed to complete."}
                                </p>
                            </div>
                        ) : (
                            <button
                                type="button"
                                // Never blocked by an earlier change still syncing: it queues
                                // behind it (FIFO) and the status is already applied optimistically.
                                onClick={() =>
                                    statusMutation.mutate({ jobId: job.id, status: primary.nextStatus })
                                }
                                className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground transition active:scale-[0.99]"
                            >
                                {primary.label}
                            </button>
                        ))}
                    {secondary && (
                        <button
                            type="button"
                            onClick={() =>
                                secondary.nextStatus === "PAUSED"
                                    ? setPauseOpen(true)
                                    : statusMutation.mutate({ jobId: job.id, status: secondary.nextStatus })
                            }
                            className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-background text-sm font-semibold transition active:scale-[0.99]"
                        >
                            {secondary.label}
                        </button>
                    )}
                </div>
            </section>

            <PauseReasonSheet
                open={pauseOpen}
                onOpenChange={setPauseOpen}
                onPause={(pause) => statusMutation.mutate({ jobId: job.id, status: "PAUSED", pause })}
            />
        </>
    );
}
