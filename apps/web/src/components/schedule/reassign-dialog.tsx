"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "../ui/dialog";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Input } from "../ui/input";
import { toast } from "../ui/use-toast";
import { ONLINE_ONLY_MUTATION } from "../../lib/offline-mutations";
import api from "../../lib/api";
import { isChangedElsewhere, mergeLatest } from "../../lib/edit-merge";
import { ChangedElsewhereNotice } from "../jobs/changed-elsewhere-notice";
import { loadedSlot } from "./loaded-slot";
import { patchJobSchedule, useOverlapConfirm } from "./schedule-conflict";
import { NOTIFY_CUSTOMER_LABEL, useNotifyCustomerPreference } from "./notify-preference";

interface Tech {
    id: string;
    email: string | null;
    firstName?: string | null;
    lastName?: string | null;
}

interface VanTeam {
    id: string;
    name: string;
}

interface ReassignDialogProps {
    open: boolean;
    onClose: () => void;
    jobId: string | null;
    currentTechId?: string | null;
    currentVanId?: string | null;
    currentStart?: string | null;
    currentEnd?: string | null;
    techs: Tech[];
    vans: VanTeam[];
    onReassigned?: () => void;
}

const techLabel = (t: Tech) =>
    [t.firstName, t.lastName].filter(Boolean).join(" ") || t.email?.split("@")[0] || "Unknown";

// Convert any ISO/UTC string, FullCalendar offset string, or Date into the
// LOCAL `yyyy-MM-ddTHH:mm` value a datetime-local input expects. Slicing the
// raw ISO string would feed the UTC wall-clock into a local field, shifting the
// time by the SAST offset on both display and save.
const toLocalInput = (value?: string | null) =>
    value ? format(new Date(value), "yyyy-MM-dd'T'HH:mm") : "";

export function ReassignDialog({
    open,
    onClose,
    jobId,
    currentTechId,
    currentVanId,
    currentStart,
    currentEnd,
    techs,
    vans,
    onReassigned,
}: ReassignDialogProps) {
    const queryClient = useQueryClient();
    const { confirmOverlap, overlapDialog } = useOverlapConfirm();
    const isAssigned = Boolean(currentTechId || currentVanId);
    const [assignmentType, setAssignmentType] = useState<"tech" | "van" | "unassign">(
        currentVanId ? "van" : currentTechId ? "tech" : "tech"
    );
    const [techId, setTechId] = useState(currentTechId ?? "");
    const [vanId, setVanId] = useState(currentVanId ?? "");
    const [scheduledStart, setScheduledStart] = useState(toLocalInput(currentStart));
    const [scheduledEnd, setScheduledEnd] = useState(toLocalInput(currentEnd));

    const [notifyCustomer, setNotifyCustomer] = useNotifyCustomerPreference();

    // The booking as this form was filled from it; the server refuses to undo a newer one.
    const [loaded, setLoaded] = useState({
        techId: currentTechId ?? "",
        vanId: currentVanId ?? "",
        start: currentStart ?? "",
        end: currentEnd ?? "",
    });
    const [changedElsewhere, setChangedElsewhere] = useState<string | null>(null);

    const loadLatest = useMutation({
        ...ONLINE_ONLY_MUTATION,
        mutationFn: () => api.get(`/jobs/${jobId}`).then((r) => r.data.data.job),
        onSuccess: (job) => {
            const latest = {
                techId: job.techId ?? "",
                vanId: job.vanId ?? "",
                start: job.scheduledStart ?? "",
                end: job.scheduledEnd ?? "",
            };
            const asForm = (b: typeof latest) => ({ ...b, start: toLocalInput(b.start), end: toLocalInput(b.end) });
            const { form } = mergeLatest(
                asForm(loaded),
                { techId, vanId, start: scheduledStart, end: scheduledEnd },
                asForm(latest)
            );
            setTechId(form.techId);
            setVanId(form.vanId);
            setScheduledStart(form.start);
            setScheduledEnd(form.end);
            if (assignmentType !== "unassign" && !(assignmentType === "tech" ? form.techId : form.vanId)) {
                setAssignmentType(form.vanId ? "van" : "tech");
            }
            setLoaded(latest);
            setChangedElsewhere(null);
            onReassigned?.();
        },
        onError: () => toast({ title: "Could not load the latest version", variant: "destructive" }),
    });

    const timeMoved =
        Boolean(currentStart) && Boolean(scheduledStart) && scheduledStart !== toLocalInput(currentStart);

    const firstBooked =
        !(currentStart && isAssigned) &&
        Boolean(scheduledStart) &&
        ((assignmentType === "tech" && Boolean(techId)) || (assignmentType === "van" && Boolean(vanId))) &&
        new Date(scheduledStart).getTime() > Date.now();
    const concernsCustomer = timeMoved || firstBooked;

    // The visit keeps its length when its start moves; otherwise an earlier start stretches it over days.
    const moveStart = (value: string) => {
        const length = new Date(scheduledEnd).getTime() - new Date(scheduledStart).getTime();
        if (value && length > 0) setScheduledEnd(toLocalInput(new Date(new Date(value).getTime() + length).toISOString()));
        setScheduledStart(value);
    };

    const invalidRange =
        Boolean(scheduledStart) &&
        Boolean(scheduledEnd) &&
        new Date(scheduledEnd) <= new Date(scheduledStart);

    const mutation = useMutation({
        ...ONLINE_ONLY_MUTATION,
        mutationFn: async () => {
            if (!jobId) return "declined" as const;
            const payload: Record<string, unknown> = {};
            if (assignmentType === "tech") {
                payload.techId = techId || null;
                payload.vanId = null;
            } else if (assignmentType === "van") {
                payload.vanId = vanId || null;
                payload.techId = null;
            } else {
                payload.techId = null;
                payload.vanId = null;
            }
            if (scheduledStart) payload.scheduledStart = new Date(scheduledStart).toISOString();
            if (scheduledEnd) payload.scheduledEnd = new Date(scheduledEnd).toISOString();
            payload.notifyCustomer = notifyCustomer;
            payload.loaded = loadedSlot(loaded);
            return patchJobSchedule(jobId, payload, confirmOverlap);
        },
        onSuccess: async (result) => {
            if (result === "declined") return;
            const newTechId = assignmentType === "tech" ? techId || null : null;
            const newVanId = assignmentType === "van" ? vanId || null : null;
            const assignmentChanged = newTechId !== (currentTechId ?? null) || newVanId !== (currentVanId ?? null);
            toast({
                title: !assignmentChanged ? "Job rescheduled" : isAssigned ? "Job re-assigned" : "Job assigned",
                description: concernsCustomer ? (notifyCustomer ? "Customer notice sent (SMS, or email if there is no mobile number)." : "Customer was not notified.") : undefined,
            });
            await queryClient.invalidateQueries({ queryKey: ["unscheduled-jobs"] });
            onReassigned?.();
            onClose();
        },
        onError: (err: any) => {
            if (isChangedElsewhere(err)) {
                setChangedElsewhere(err.response.data.message);
                return;
            }
            const msg = err?.response?.data?.message || "Could not re-assign job";
            toast({ title: msg, variant: "destructive" });
        },
    });

    if (!jobId) return null;

    return (
        <>
        <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{isAssigned ? "Re-assign job" : "Assign job"}</DialogTitle>
                </DialogHeader>

                <div className="space-y-4">
                    {changedElsewhere && (
                        <ChangedElsewhereNotice
                            message={changedElsewhere}
                            loading={loadLatest.isPending}
                            onLoadLatest={() => loadLatest.mutate()}
                        />
                    )}
                    <div className="space-y-2">
                        <Label>Assign to</Label>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                onClick={() => setAssignmentType("tech")}
                                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition ${
                                    assignmentType === "tech"
                                        ? "border-slate-900 bg-slate-900 text-white"
                                        : "border-border hover:bg-slate-50"
                                }`}
                            >
                                Technician
                            </button>
                            <button
                                type="button"
                                onClick={() => setAssignmentType("van")}
                                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition ${
                                    assignmentType === "van"
                                        ? "border-slate-900 bg-slate-900 text-white"
                                        : "border-border hover:bg-slate-50"
                                }`}
                            >
                                Van team
                            </button>
                            <button
                                type="button"
                                onClick={() => setAssignmentType("unassign")}
                                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition ${
                                    assignmentType === "unassign"
                                        ? "border-rose-600 bg-rose-50 text-rose-700"
                                        : "border-border hover:bg-slate-50"
                                }`}
                            >
                                Unassign
                            </button>
                        </div>
                    </div>

                    {assignmentType === "tech" && (
                        <div className="space-y-2">
                            <Label htmlFor="re-tech">Technician</Label>
                            <select
                                id="re-tech"
                                value={techId}
                                onChange={(e) => setTechId(e.target.value)}
                                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
                            >
                                <option value="">Select technician</option>
                                {techs.map((t) => (
                                    <option key={t.id} value={t.id}>
                                        {techLabel(t)}
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}

                    {assignmentType === "van" && (
                        <div className="space-y-2">
                            <Label htmlFor="re-van">Van team</Label>
                            <select
                                id="re-van"
                                value={vanId}
                                onChange={(e) => setVanId(e.target.value)}
                                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
                            >
                                <option value="">Select van</option>
                                {vans.map((v) => (
                                    <option key={v.id} value={v.id}>
                                        {v.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <Label htmlFor="re-start">Start</Label>
                            <Input
                                id="re-start"
                                type="datetime-local"
                                value={scheduledStart}
                                onChange={(e) => moveStart(e.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="re-end">End</Label>
                            <Input
                                id="re-end"
                                type="datetime-local"
                                value={scheduledEnd}
                                onChange={(e) => setScheduledEnd(e.target.value)}
                            />
                        </div>
                    </div>

                    {invalidRange && (
                        <p className="text-sm text-rose-600">End time must be after the start time.</p>
                    )}

                    {concernsCustomer && (
                        <label className="flex items-center gap-2 text-sm">
                            <input
                                type="checkbox"
                                checked={notifyCustomer}
                                onChange={(e) => setNotifyCustomer(e.target.checked)}
                                className="h-4 w-4 rounded border-border"
                            />
                            {NOTIFY_CUSTOMER_LABEL}
                        </label>
                    )}
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        onClick={() => mutation.mutate()}
                        disabled={
                            mutation.isPending ||
                            invalidRange ||
                            (assignmentType === "tech" && !techId) ||
                            (assignmentType === "van" && !vanId)
                        }
                    >
                        {mutation.isPending ? "Saving…" : isAssigned ? "Re-assign" : "Assign"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
        {overlapDialog}
        </>
    );
}
