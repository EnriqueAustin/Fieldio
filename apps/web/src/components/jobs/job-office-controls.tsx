"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, XCircle, RotateCcw, CalendarClock, CheckCircle2 } from "lucide-react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { ReassignDialog } from "@/components/schedule/reassign-dialog";
import { showScheduleWarnings } from "@/components/schedule/schedule-conflict";
import { JobTypeSelect } from "@/components/jobs/job-type-select";
import { ChangedElsewhereNotice } from "@/components/jobs/changed-elsewhere-notice";
import { NOTIFY_CUSTOMER_LABEL, useNotifyCustomerPreference } from "@/components/schedule/notify-preference";
import { isChangedElsewhere, mergeLatest } from "@/lib/edit-merge";
import { isFieldStaff } from "@/lib/utils";

interface Tech {
    id: string;
    worksInField?: boolean;
    email: string | null;
    firstName?: string | null;
    lastName?: string | null;
    role: string;
}

interface VanTeam {
    id: string;
    name: string;
    active?: boolean;
}

interface OfficeJob {
    id: string;
    title: string;
    description?: string | null;
    priority?: string | null;
    template?: { id: string; name: string } | null;
    status: string;
    techId?: string | null;
    vanId?: string | null;
    scheduledStart?: string | null;
    scheduledEnd?: string | null;
    invoice?: { id: string } | null;
    updatedAt?: string;
}

const formOf = (job: OfficeJob) => ({
    title: job.title,
    description: job.description ?? "",
    priority: job.priority ?? "MEDIUM",
    templateId: job.template?.id ?? "",
});
type EditForm = ReturnType<typeof formOf>;

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "EMERGENCY"] as const;

export function JobOfficeControls({
    job,
    role,
    onChanged,
}: {
    job: OfficeJob;
    role: string;
    onChanged: () => void;
}) {
    const queryClient = useQueryClient();
    const [editOpen, setEditOpen] = useState(false);
    const [cancelOpen, setCancelOpen] = useState(false);
    const [reopenOpen, setReopenOpen] = useState(false);
    const [reassignOpen, setReassignOpen] = useState(false);
    const [completeOpen, setCompleteOpen] = useState(false);

    const [editForm, setEditForm] = useState<EditForm>(() => formOf(job));
    // The job as this form was filled from it, so a save sends and guards only what was changed here.
    const [loadedJob, setLoadedJob] = useState<OfficeJob>(job);
    const [officeNote, setOfficeNote] = useState("");
    const [changedElsewhere, setChangedElsewhere] = useState<string | null>(null);
    const [theirs, setTheirs] = useState<Partial<EditForm>>({});
    const [cancelReason, setCancelReason] = useState("");
    const [cancelNotifyCustomer, setCancelNotifyCustomer] = useState(true);
    const [reopenReason, setReopenReason] = useState("");
    const [reopenNotifyCustomer, setReopenNotifyCustomer] = useNotifyCustomerPreference();
    const [completeNote, setCompleteNote] = useState("");

    // ADMIN / OFFICE may reopen; cancel is ADMIN / OFFICE / DISPATCHER.
    const canReopen = role === "ADMIN" || role === "OFFICE";
    const isCanceled = job.status === "CANCELED";
    const isCompleted = job.status === "COMPLETED";
    // A finished job can only be reopened while it has not been invoiced.
    const reopenable = isCanceled || (isCompleted && !job.invoice);
    const cancelable = !isCanceled && !isCompleted;
    // Office completion (no field events) is ADMIN / OFFICE / DISPATCHER, like cancel.
    const canComplete = role === "ADMIN" || role === "OFFICE" || role === "DISPATCHER";
    const completable = !isCanceled && !isCompleted;

    // Technician + van pickers for the reassign dialog, loaded on demand.
    const { data: techs = [] } = useQuery<Tech[]>({
        queryKey: ["users", "technicians"],
        queryFn: () =>
            api.get("/users").then((r) =>
                (r.data.data.users as Tech[]).filter(isFieldStaff)
            ),
        enabled: reassignOpen,
    });
    const { data: vans = [] } = useQuery<VanTeam[]>({
        queryKey: ["vans", "active"],
        queryFn: () =>
            api
                .get("/vans")
                .then((r) => (r.data.data.vans ?? []).filter((v: VanTeam) => v.active))
                .catch(() => []),
        enabled: reassignOpen,
    });

    const invalidate = () => {
        onChanged();
        void queryClient.invalidateQueries({ queryKey: ["job", job.id] });
    };

    const saveEdit = useMutation({
        mutationFn: async () => {
            const before = formOf(loadedJob);
            const fields = (Object.keys(before) as (keyof EditForm)[]).filter((f) => editForm[f] !== before[f]);
            const pick = (from: EditForm) =>
                Object.fromEntries(fields.map((f) => [f, f === "templateId" ? from[f] || null : from[f]]));
            if (fields.length > 0) {
                const res = await api.patch(`/jobs/${job.id}`, {
                    ...pick(editForm),
                    loaded: pick(before),
                    expectedUpdatedAt: loadedJob.updatedAt,
                });
                showScheduleWarnings(res);
                // The note below can still fail; saving again must then not send these fields twice.
                const saved = res.data?.data?.job;
                setLoadedJob({
                    ...loadedJob,
                    ...editForm,
                    template: editForm.templateId ? { id: editForm.templateId, name: "" } : null,
                    updatedAt: saved?.updatedAt ?? loadedJob.updatedAt,
                });
            }
            if (officeNote.trim()) {
                await api.post(`/jobs/${job.id}/notes`, { message: officeNote.trim(), officeOnly: true });
            }
        },
        onSuccess: () => {
            toast({ title: "Job updated" });
            setEditOpen(false);
            invalidate();
        },
        onError: (err: any) => {
            if (isChangedElsewhere(err)) {
                setChangedElsewhere(err.response.data.message);
                return;
            }
            toast({
                title: err?.response?.data?.message || "Could not update the job",
                variant: "destructive",
            });
        },
    });

    const loadLatest = useMutation({
        mutationFn: () => api.get(`/jobs/${job.id}`).then((r) => r.data.data.job as OfficeJob),
        onSuccess: (latest) => {
            const merged = mergeLatest(formOf(loadedJob), editForm, formOf(latest));
            setEditForm(merged.form);
            setTheirs(merged.theirs);
            setLoadedJob(latest);
            setChangedElsewhere(null);
            invalidate();
        },
        onError: () => toast({ title: "Could not load the latest version", variant: "destructive" }),
    });

    const openEdit = () => {
        setEditForm(formOf(job));
        setLoadedJob(job);
        setOfficeNote("");
        setChangedElsewhere(null);
        setTheirs({});
        setEditOpen(true);
    };

    const savedValue = (field: keyof EditForm, label?: string) =>
        theirs[field] === undefined ? null : (
            <p className="text-xs text-amber-800">
                Saved by someone else: {label ?? (theirs[field] || "empty")}{" "}
                <button
                    type="button"
                    className="font-semibold underline"
                    onClick={() => {
                        setEditForm({ ...editForm, [field]: theirs[field] });
                        setTheirs({ ...theirs, [field]: undefined });
                    }}
                >
                    Use this
                </button>
            </p>
        );

    const cancelJob = useMutation({
        mutationFn: () =>
            api.post(`/jobs/${job.id}/cancel`, {
                reason: cancelReason.trim(),
                notifyCustomer: cancelNotifyCustomer,
            }),
        onSuccess: () => {
            toast({ title: "Job cancelled" });
            setCancelOpen(false);
            setCancelReason("");
            setCancelNotifyCustomer(true);
            invalidate();
        },
        onError: (err: any) =>
            toast({
                title: err?.response?.data?.message || "Could not cancel the job",
                variant: "destructive",
            }),
    });

    const reopenJob = useMutation({
        mutationFn: () =>
            api.post(`/jobs/${job.id}/reopen`, {
                reason: reopenReason.trim(),
                ...(isCanceled ? { notifyCustomer: reopenNotifyCustomer } : {}),
            }),
        onSuccess: (res) => {
            const why = res.data?.data?.unscheduledReason as string | null | undefined;
            toast(
                why
                    ? { title: "Job reopened without a time", description: `${why}. Book a new time for it.` }
                    : { title: "Job reopened" }
            );
            setReopenOpen(false);
            setReopenReason("");
            invalidate();
        },
        onError: (err: any) =>
            toast({
                title: err?.response?.data?.message || "Could not reopen the job",
                variant: "destructive",
            }),
    });

    // Closes the job without field events: no time entries and no customer messages.
    const completeJob = useMutation({
        mutationFn: () =>
            api.post(`/jobs/${job.id}/complete`, completeNote.trim() ? { note: completeNote.trim() } : {}),
        onSuccess: () => {
            toast({ title: "Job marked complete" });
            setCompleteOpen(false);
            setCompleteNote("");
            invalidate();
        },
        onError: (err: any) =>
            toast({
                title: err?.response?.data?.message || "Could not complete the job",
                variant: "destructive",
            }),
    });

    return (
        <>
            <div className="flex flex-wrap items-center gap-2">
                {canComplete && completable && (
                    <Button
                        size="sm"
                        className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                        onClick={() => setCompleteOpen(true)}
                    >
                        <CheckCircle2 className="h-4 w-4" /> Mark complete
                    </Button>
                )}
                <Button
                    variant="outline"
                    size="sm"
                    className="gap-2"
                    onClick={openEdit}
                >
                    <Pencil className="h-4 w-4" /> Edit
                </Button>
                <Button
                    variant="outline"
                    size="sm"
                    className="gap-2"
                    onClick={() => setReassignOpen(true)}
                >
                    <CalendarClock className="h-4 w-4" /> Reschedule / reassign
                </Button>
                {cancelable && (
                    <Button
                        variant="outline"
                        size="sm"
                        className="gap-2 text-rose-600 hover:text-rose-700"
                        onClick={() => setCancelOpen(true)}
                    >
                        <XCircle className="h-4 w-4" /> Cancel job
                    </Button>
                )}
                {canReopen && reopenable && (
                    <Button
                        variant="outline"
                        size="sm"
                        className="gap-2"
                        onClick={() => setReopenOpen(true)}
                    >
                        <RotateCcw className="h-4 w-4" /> Reopen
                    </Button>
                )}
            </div>

            {/* Edit */}
            <Dialog open={editOpen} onOpenChange={setEditOpen}>
                <DialogContent className="max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Edit job</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        {changedElsewhere && (
                            <ChangedElsewhereNotice
                                message={changedElsewhere}
                                loading={loadLatest.isPending}
                                onLoadLatest={() => loadLatest.mutate()}
                            />
                        )}
                        <div className="space-y-1.5">
                            <Label htmlFor="job-title">Title</Label>
                            <Input
                                id="job-title"
                                value={editForm.title}
                                onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                            />
                            {savedValue("title")}
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="job-priority">Priority</Label>
                            <select
                                id="job-priority"
                                value={editForm.priority}
                                onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}
                                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
                            >
                                {PRIORITIES.map((p) => (
                                    <option key={p} value={p}>
                                        {p.charAt(0) + p.slice(1).toLowerCase()}
                                    </option>
                                ))}
                            </select>
                            {savedValue("priority", theirs.priority && theirs.priority.charAt(0) + theirs.priority.slice(1).toLowerCase())}
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="job-type">Job type</Label>
                            <JobTypeSelect
                                id="job-type"
                                value={editForm.templateId}
                                onChange={(templateId) => setEditForm({ ...editForm, templateId })}
                                current={loadedJob.template?.name ? loadedJob.template : job.template}
                                className="h-11 rounded-lg"
                            />
                            {savedValue("templateId", loadedJob.template?.name || "no job type")}
                            <p className="text-xs text-muted-foreground">
                                Decides the required forms (such as a CoC) and adds the job type&apos;s checklist items.
                            </p>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="job-description">Description</Label>
                            <Textarea
                                id="job-description"
                                rows={3}
                                value={editForm.description}
                                onChange={(e) =>
                                    setEditForm({ ...editForm, description: e.target.value })
                                }
                            />
                            {savedValue("description")}
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="job-notes">Add an internal note</Label>
                            <Textarea
                                id="job-notes"
                                rows={2}
                                placeholder="Optional — visible to the office only"
                                maxLength={2000}
                                value={officeNote}
                                onChange={(e) => setOfficeNote(e.target.value)}
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setEditOpen(false)}>
                            Cancel
                        </Button>
                        <Button
                            onClick={() => saveEdit.mutate()}
                            disabled={!editForm.title.trim() || saveEdit.isPending}
                        >
                            {saveEdit.isPending ? "Saving…" : "Save changes"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Cancel */}
            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Cancel this job</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <p className="text-sm text-muted-foreground">
                            A reason is recorded on the job and helps the office track why work
                            fell away.
                        </p>
                        <div className="space-y-1.5">
                            <Label htmlFor="cancel-reason">Reason</Label>
                            <Textarea
                                id="cancel-reason"
                                rows={3}
                                placeholder="e.g. Customer rescheduled / duplicate booking"
                                value={cancelReason}
                                onChange={(e) => setCancelReason(e.target.value)}
                            />
                        </div>
                        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
                            <div className="space-y-0.5">
                                <Label htmlFor="cancel-notify-customer">Tell the customer</Label>
                                <p className="text-xs text-muted-foreground">
                                    Sends a cancellation message when customer notifications are
                                    on in Settings. The assigned technician and crew are always told.
                                </p>
                            </div>
                            <Switch
                                id="cancel-notify-customer"
                                checked={cancelNotifyCustomer}
                                onCheckedChange={setCancelNotifyCustomer}
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setCancelOpen(false)}>
                            Keep job
                        </Button>
                        <Button
                            className="bg-rose-600 hover:bg-rose-700"
                            onClick={() => cancelJob.mutate()}
                            disabled={!cancelReason.trim() || cancelJob.isPending}
                        >
                            {cancelJob.isPending ? "Cancelling…" : "Cancel job"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Mark complete (office) */}
            <Dialog open={completeOpen} onOpenChange={setCompleteOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Mark this job complete</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <p className="text-sm text-muted-foreground">
                            Use this when the work was done but not recorded in the field app.
                            The customer is not messaged and no hours are added. Correct the
                            technician&apos;s hours on the timesheet if needed.
                        </p>
                        <div className="space-y-1.5">
                            <Label htmlFor="complete-note">Note (optional)</Label>
                            <Textarea
                                id="complete-note"
                                rows={3}
                                maxLength={1000}
                                placeholder="e.g. Confirmed with the customer by phone"
                                value={completeNote}
                                onChange={(e) => setCompleteNote(e.target.value)}
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setCompleteOpen(false)}>
                            Back
                        </Button>
                        <Button
                            className="bg-emerald-600 hover:bg-emerald-700"
                            onClick={() => completeJob.mutate()}
                            disabled={completeJob.isPending}
                        >
                            {completeJob.isPending ? "Completing…" : "Mark complete"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Reopen */}
            <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Reopen this job</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="reopen-reason">Reason</Label>
                            <Textarea
                                id="reopen-reason"
                                rows={3}
                                placeholder="e.g. Customer called back / follow-up needed"
                                value={reopenReason}
                                onChange={(e) => setReopenReason(e.target.value)}
                            />
                        </div>
                        {isCanceled && job.scheduledStart && (
                            <div className="flex items-start justify-between gap-4 rounded-md border p-3">
                                <div className="space-y-0.5">
                                    <Label htmlFor="reopen-notify-customer">{NOTIFY_CUSTOMER_LABEL}</Label>
                                    <p className="text-xs text-muted-foreground">
                                        The visit gets its old time back if that is still ahead and free. If
                                        not, the job comes back without a time and nobody is told.
                                    </p>
                                </div>
                                <Switch
                                    id="reopen-notify-customer"
                                    checked={reopenNotifyCustomer}
                                    onCheckedChange={setReopenNotifyCustomer}
                                />
                            </div>
                        )}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setReopenOpen(false)}>
                            Close
                        </Button>
                        <Button
                            onClick={() => reopenJob.mutate()}
                            disabled={!reopenReason.trim() || reopenJob.isPending}
                        >
                            {reopenJob.isPending ? "Reopening…" : "Reopen job"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Reschedule / reassign — reuses the schedule board's dialog */}
            {reassignOpen && (
                <ReassignDialog
                    open
                    onClose={() => setReassignOpen(false)}
                    jobId={job.id}
                    currentTechId={job.techId}
                    currentVanId={job.vanId}
                    currentStart={job.scheduledStart}
                    currentEnd={job.scheduledEnd}
                    techs={techs}
                    vans={vans}
                    onReassigned={invalidate}
                />
            )}
        </>
    );
}
