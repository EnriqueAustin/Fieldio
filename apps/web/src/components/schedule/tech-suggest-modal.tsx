"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import api from "../../lib/api";
import { Car, Check, Clock } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog";
import { toast } from "../ui/use-toast";
import { ONLINE_ONLY_MUTATION } from "../../lib/offline-mutations";
import { patchJobSchedule, useOverlapConfirm } from "./schedule-conflict";

interface SuggestedSlot {
    start: string;
    end: string;
    source: "job_slot" | "free_now" | "next_free";
}

interface Candidate {
    techId: string;
    name: string;
    avatarUrl: string | null;
    skills: string[];
    skillCoverage: number;
    conflicts: number;
    onLeave?: boolean;
    score: number;
    distanceKm: number | null;
    reasons: string[];
    travelMinutes?: number | null;
    suggestedSlot?: SuggestedSlot | null;
}

const slotLabel = (slot: SuggestedSlot) =>
    `${format(new Date(slot.start), "EEE d MMM, HH:mm")}–${format(new Date(slot.end), "HH:mm")}`;

const reasonTone = (reason: string) => {
    if (reason.startsWith("On leave") || reason.startsWith("Already booked") || reason.startsWith("Missing")) {
        return "text-rose-600";
    }
    if (reason.startsWith("Free") || reason.startsWith("Has all")) return "text-emerald-700";
    return "";
};

export function TechSuggestModal({
    jobId,
    onClose,
    onAssigned,
}: {
    jobId: string | null;
    onClose: () => void;
    onAssigned?: () => void;
}) {
    const qc = useQueryClient();
    const { confirmOverlap, overlapDialog } = useOverlapConfirm();
    const { data, isLoading, isError } = useQuery({
        queryKey: ["suggest-techs", jobId],
        queryFn: () =>
            api.get(`/schedule/jobs/${jobId}/suggest-techs`).then((r) => r.data.data as { requiredSkills: string[]; candidates: Candidate[] }),
        enabled: !!jobId,
    });

    const assign = useMutation({
        ...ONLINE_ONLY_MUTATION,
        // A slot the suggestion proposes (right now, or their next free time) is booked with the assignment.
        mutationFn: (c: Candidate) => {
            const slot = c.suggestedSlot && c.suggestedSlot.source !== "job_slot" ? c.suggestedSlot : null;
            return patchJobSchedule(
                jobId!,
                { techId: c.techId, ...(slot ? { scheduledStart: slot.start, scheduledEnd: slot.end } : {}) },
                confirmOverlap
            ).then((result) => ({ result, c, slot }));
        },
        onSuccess: ({ result, c, slot }) => {
            if (result === "declined") return;
            qc.invalidateQueries({ queryKey: ["unscheduled-jobs"] });
            toast({
                title: slot ? `${c.name} booked for ${slotLabel(slot)}` : `${c.name} assigned`,
            });
            onAssigned?.();
            onClose();
        },
        onError: (err: any) => {
            toast({
                title: err?.response?.data?.message || "Could not assign technician",
                variant: "destructive",
            });
        },
    });

    if (!jobId) return null;

    return (
        <>
        <Dialog open={!!jobId} onOpenChange={(v) => !v && onClose()}>
            <DialogContent className="max-w-xl max-h-[80vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Suggested technicians</DialogTitle>
                    {data?.requiredSkills.length ? (
                        <p className="text-xs text-muted-foreground">
                            Required: {data.requiredSkills.join(", ")}
                        </p>
                    ) : (
                        <p className="text-xs text-muted-foreground">No specific skills required.</p>
                    )}
                </DialogHeader>

                {isLoading && <div className="text-sm text-muted-foreground">Loading…</div>}
                {isError && (
                    <div className="text-sm text-rose-600">Could not load suggestions. Close this and try again.</div>
                )}

                <div className="space-y-2">
                    {data?.candidates.map((c, idx) => {
                        const great = c.skillCoverage === 1 && c.conflicts === 0 && !c.onLeave;
                        return (
                            <div key={c.techId} className={`rounded-lg border p-3 flex items-center justify-between gap-3 ${great ? "border-emerald-300 bg-emerald-50" : "border-border"}`}>
                                <div className="flex-1 min-w-0">
                                    <div className="font-medium text-sm flex items-center gap-2">
                                        {idx === 0 && great && <span className="text-emerald-600 text-xs uppercase font-bold">Best match</span>}
                                        {c.name}
                                    </div>
                                    {(c.suggestedSlot || c.travelMinutes != null || c.distanceKm != null) && (
                                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-medium">
                                            {c.suggestedSlot && (
                                                <span className="inline-flex items-center gap-1">
                                                    <Clock className="h-3.5 w-3.5" aria-hidden />
                                                    {slotLabel(c.suggestedSlot)}
                                                </span>
                                            )}
                                            {(c.travelMinutes != null || c.distanceKm != null) && (
                                                <span className="inline-flex items-center gap-1">
                                                    <Car className="h-3.5 w-3.5" aria-hidden />
                                                    {[
                                                        c.distanceKm != null ? `${c.distanceKm} km` : null,
                                                        c.travelMinutes != null ? `about ${c.travelMinutes} min drive` : null,
                                                    ]
                                                        .filter(Boolean)
                                                        .join(", ")}
                                                </span>
                                            )}
                                        </p>
                                    )}
                                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                                        {c.reasons.map((reason) => (
                                            <li key={reason} className={reasonTone(reason)}>
                                                {reason}
                                            </li>
                                        ))}
                                    </ul>
                                    {c.skills.length > 0 && (
                                        <div className="flex flex-wrap gap-1 mt-1.5">
                                            {c.skills.map((s) => (
                                                <span key={s} className="text-[10px] bg-muted text-muted-foreground rounded px-1.5 py-0.5">{s}</span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <button
                                    disabled={assign.isPending || c.onLeave}
                                    onClick={() => assign.mutate(c)}
                                    className="bg-primary text-primary-foreground rounded-lg px-3 py-2 text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1"
                                >
                                    <Check className="h-4 w-4" />
                                    {c.suggestedSlot && c.suggestedSlot.source !== "job_slot" ? "Assign and book" : "Assign"}
                                </button>
                            </div>
                        );
                    })}
                    {data && data.candidates.length === 0 && (
                        <div className="text-sm text-muted-foreground italic">No technicians available.</div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
        {overlapDialog}
        </>
    );
}
