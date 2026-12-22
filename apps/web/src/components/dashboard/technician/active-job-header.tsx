"use client";

import { CalendarClock, Clock, Info, MapPin, MapPinOff } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { Button } from "../../ui/button";
import { LiveTimer } from "./live-timer";
import { QuickActions, StatusStepper } from "./field-ui";
import { useLocationSharingStatus } from "./use-location-sharing";
import {
    getAddress,
    getJobTiming,
    getPrimaryAction,
    getSecondaryAction,
    PRIORITY_BADGE,
    STATUS_LABELS,
    STATUS_STYLES,
    type TechnicianJob,
} from "./types";

interface ActiveJobHeaderProps {
    job: TechnicianJob;
    nextStatus: TechnicianJob["status"] | null;
    canComplete: boolean;
    // Kept for callers; navigation now comes from the QuickActions row.
    mapsHref?: string;
    onChangeStatus: (status: TechnicianJob["status"]) => void;
    // On mobile the primary status button lives in the sticky action bar, so the
    // header hides its own copy to avoid a duplicate.
    hideStatusButton?: boolean;
    // Overrides the default checklist/signature amber hint when a different gate
    // (e.g. a required compliance form) is the actual blocker.
    blockReason?: string;
}

// The tech must always be able to see when their location is being shared.
export function LocationSharingIndicator() {
    const status = useLocationSharingStatus();
    if (status === "sharing") {
        return (
            <div
                role="status"
                className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
            >
                <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                </span>
                <span>Sharing your location with the customer until you arrive</span>
            </div>
        );
    }
    if (status === "paused") {
        return (
            <div role="status" className="flex items-start gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Location sharing paused while the app is in the background.</span>
            </div>
        );
    }
    if (status === "denied" || status === "unsupported") {
        return (
            <div role="status" className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <MapPinOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                    {status === "denied"
                        ? "Location is off. Allow location for this site in your browser settings so customers can see you’re on the way."
                        : "This device can’t share its location, so the customer won’t see you on the map."}
                </span>
            </div>
        );
    }
    return null;
}

export function ActiveJobHeader({
    job,
    canComplete,
    onChangeStatus,
    hideStatusButton = false,
    blockReason,
}: ActiveJobHeaderProps) {
    const commsHint =
        job.status === "ASSIGNED"
            ? "“Start route” texts the customer a live tracking link automatically."
            : job.status === "EN_ROUTE"
            ? "Customer has the tracking link — they’re notified you’re on the way."
            : job.status === "ON_SITE"
            ? "Customer was notified you arrived. Completing sends them a job summary by email and WhatsApp."
            : job.status === "PAUSED"
            ? "Paused — your clock is stopped. Tap Resume when you head back, or “I’m on site” if you’re already there."
            : job.status === "COMPLETED"
            ? "Customer was sent the completion summary automatically by email and WhatsApp."
            : null;

    const priority = PRIORITY_BADGE[job.priority];
    const primary = getPrimaryAction(job);
    const secondary = getSecondaryAction(job);
    // A paused job's clock is off, so a running timer would mislead.
    const showTimer = Boolean(job.actualStart) && job.status !== "COMPLETED" && job.status !== "PAUSED";

    return (
        <Card>
            <CardHeader className="gap-4 p-4 md:flex-row md:items-start md:justify-between md:p-6">
                <div className="min-w-0 flex-1 space-y-3">
                    <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[job.status]}`}>
                                {STATUS_LABELS[job.status]}
                            </span>
                            {priority && (
                                <span
                                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${priority.className}`}
                                >
                                    {priority.label}
                                </span>
                            )}
                            {showTimer && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium tabular-nums text-slate-700">
                                    <Clock className="h-3.5 w-3.5" />
                                    <LiveTimer start={job.actualStart as string} end={job.actualEnd} />
                                </span>
                            )}
                        </div>
                        <CardTitle className="text-xl leading-snug">{job.title}</CardTitle>
                        <div className="text-sm font-medium">{job.customer.name}</div>
                        <div className="space-y-1 text-sm text-muted-foreground">
                            <div className="flex items-start gap-2">
                                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                                <span>{getAddress(job)}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <CalendarClock className="h-4 w-4 shrink-0" />
                                <span>{getJobTiming(job)}</span>
                            </div>
                        </div>
                    </div>

                    <StatusStepper status={job.status} />
                    <QuickActions job={job} />

                    {commsHint ? (
                        <div className="flex items-start gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-700">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{commsHint}</span>
                        </div>
                    ) : null}
                    {job.status === "EN_ROUTE" ? <LocationSharingIndicator /> : null}
                </div>
                {!hideStatusButton && (primary || secondary) && (
                    <div className="flex flex-wrap gap-2 md:w-56 md:flex-col">
                        {primary && (
                            <Button
                                className="h-11"
                                onClick={() => onChangeStatus(primary.nextStatus)}
                                disabled={primary.nextStatus === "COMPLETED" && !canComplete}
                            >
                                {primary.label}
                            </Button>
                        )}
                        {secondary && (
                            <Button variant="outline" className="h-11" onClick={() => onChangeStatus(secondary.nextStatus)}>
                                {secondary.label}
                            </Button>
                        )}
                    </div>
                )}
            </CardHeader>
            {!canComplete && !hideStatusButton && job.status === "ON_SITE" && (
                <CardContent className="px-4 pb-4 pt-0 md:px-6 md:pb-6">
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                        {blockReason ??
                            "Complete the required checklist items and capture a customer signature before closing this job."}
                    </div>
                </CardContent>
            )}
        </Card>
    );
}
