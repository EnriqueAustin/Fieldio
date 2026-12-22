"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  CheckCircle2,
  Receipt,
  UserRound,
  X,
  XCircle,
} from "lucide-react";
import api from "../../lib/api";
import { displayName } from "../../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { toast } from "../ui/use-toast";
import { NOTIFY_CUSTOMER_LABEL, useNotifyCustomerPreference } from "../schedule/notify-preference";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

type Action = "assign" | "reschedule" | "complete" | "cancel" | "invoice";

interface Failure {
  id: string;
  title?: string;
  error: string;
}

interface Props {
  selected: { id: string; title: string }[];
  techs: {
    id: string;
    email: string | null;
    firstName?: string | null;
    lastName?: string | null;
  }[];
  canInvoice: boolean;
  onClear: () => void;
  /** Called with the ids that failed, so they stay selected for another try. */
  onDone: (failedIds: string[]) => void;
}

const UNASSIGN = "__none__";

/** Actions on several jobs at once, for clearing a backlog. */
export function JobsBulkBar({
  selected,
  techs,
  canInvoice,
  onClear,
  onDone,
}: Props) {
  const qc = useQueryClient();
  const [open, setOpen] = useState<Action | null>(null);
  const [techId, setTechId] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [notifyCustomer, setNotifyCustomer] = useNotifyCustomerPreference();
  const [failures, setFailures] = useState<Failure[]>([]);
  const ids = selected.map((s) => s.id);
  const titleOf = (id: string) => selected.find((s) => s.id === id)?.title;

  const run = useMutation({
    mutationFn: async (
      action: Action,
    ): Promise<{ done: number; failed: Failure[] }> => {
      if (action === "invoice") {
        const r = await api.post("/finance/invoices/bulk-generate", {
          jobIds: ids,
        });
        const results = r.data.data.results as {
          jobId: string;
          ok: boolean;
          error?: string;
        }[];
        return {
          done: r.data.data.created,
          failed: results
            .filter((x) => !x.ok)
            .map((x) => ({
              id: x.jobId,
              title: titleOf(x.jobId),
              error: x.error ?? "Not invoiced",
            })),
        };
      }
      const body =
        action === "assign"
          ? { action, jobIds: ids, techId: techId === UNASSIGN ? null : techId }
          : action === "reschedule"
            ? { action, jobIds: ids, date, notifyCustomer }
            : action === "cancel"
              ? { action, jobIds: ids, reason: reason.trim() }
              : { action, jobIds: ids };
      const r = await api.post("/jobs/bulk", body);
      return { done: r.data.data.done.length, failed: r.data.data.failed };
    },
    onSuccess: ({ done, failed }) => {
      setOpen(null);
      setFailures(failed);
      const first = failed[0];
      toast({
        title: failed.length
          ? `${done} updated, ${failed.length} not changed`
          : `${done} ${done === 1 ? "job" : "jobs"} updated`,
        description: first
          ? `${first.title ?? "A job"}: ${first.error}${failed.length > 1 ? ` (and ${failed.length - 1} more, listed below)` : ""}`
          : undefined,
        variant: failed.length && !done ? "destructive" : undefined,
      });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs-counts"] });
      onDone(failed.map((f) => f.id));
    },
    onError: (e: any) =>
      toast({
        title: e?.response?.data?.message || "That didn't work. Try again.",
        variant: "destructive",
      }),
  });

  if (!selected.length && !failures.length) return null;

  const count = selected.length;
  const jobsWord = `${count} ${count === 1 ? "job" : "jobs"}`;

  return (
    <>
      {count > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white shadow-lg">
          <span className="mr-1 font-medium">{count} selected</span>
          <BarButton
            icon={UserRound}
            label="Assign"
            onClick={() => setOpen("assign")}
          />
          <BarButton
            icon={CalendarDays}
            label="Reschedule"
            onClick={() => setOpen("reschedule")}
          />
          <BarButton
            icon={CheckCircle2}
            label="Mark complete"
            onClick={() => setOpen("complete")}
          />
          {canInvoice && (
            <BarButton
              icon={Receipt}
              label="Invoice"
              onClick={() => setOpen("invoice")}
            />
          )}
          <BarButton
            icon={XCircle}
            label="Cancel jobs"
            onClick={() => setOpen("cancel")}
          />
          <button
            type="button"
            onClick={onClear}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" /> Clear
          </button>
        </div>
      )}

      {failures.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <div className="flex items-start justify-between gap-3">
            <p className="font-medium">
              {failures.length}{" "}
              {failures.length === 1 ? "job wasn't" : "jobs weren't"} changed
              {count > 0 ? " and are still selected" : ""}:
            </p>
            <button
              type="button"
              onClick={() => setFailures([])}
              aria-label="Dismiss"
              className="text-rose-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <ul className="mt-1 space-y-0.5 text-xs">
            {failures.slice(0, 8).map((f) => (
              <li key={f.id}>
                <span className="font-medium">
                  {f.title ?? f.id.slice(0, 8)}
                </span>
                : {f.error}
              </li>
            ))}
            {failures.length > 8 && <li>and {failures.length - 8} more</li>}
          </ul>
        </div>
      )}

      <Dialog
        open={open !== null}
        onOpenChange={(o) => !o && !run.isPending && setOpen(null)}
      >
        <DialogContent>
          {open === "assign" && (
            <>
              <DialogHeader>
                <DialogTitle>Assign {jobsWord}</DialogTitle>
                <DialogDescription>
                  Jobs that clash with the tech&apos;s other bookings or leave
                  are skipped and listed.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="bulk-tech">Technician</Label>
                <select
                  id="bulk-tech"
                  value={techId}
                  onChange={(e) => setTechId(e.target.value)}
                  className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
                >
                  <option value="">Choose…</option>
                  {techs.map((t) => (
                    <option key={t.id} value={t.id}>
                      {displayName(t)}
                    </option>
                  ))}
                  <option value={UNASSIGN}>Nobody (unassign)</option>
                </select>
              </div>
            </>
          )}
          {open === "reschedule" && (
            <>
              <DialogHeader>
                <DialogTitle>Move {jobsWord} to another day</DialogTitle>
                <DialogDescription>
                  Each job keeps its start time and length. Unscheduled jobs go
                  in at 08:00. Finished or cancelled jobs are skipped.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="bulk-date">New day</Label>
                <Input
                  id="bulk-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={notifyCustomer}
                  onChange={(e) => setNotifyCustomer(e.target.checked)}
                  className="h-4 w-4 rounded border-border"
                />
                {NOTIFY_CUSTOMER_LABEL}
              </label>
            </>
          )}
          {open === "complete" && (
            <DialogHeader>
              <DialogTitle>Mark {jobsWord} complete?</DialogTitle>
              <DialogDescription>
                Use this for work that was done but never closed in the app.
                Each job is logged as completed by the office.
              </DialogDescription>
            </DialogHeader>
          )}
          {open === "invoice" && (
            <DialogHeader>
              <DialogTitle>Create invoices for {jobsWord}?</DialogTitle>
              <DialogDescription>
                Draft invoices are made from each job&apos;s line items, ready
                to check and send. Cancelled jobs and jobs that already have an
                invoice are skipped.
              </DialogDescription>
            </DialogHeader>
          )}
          {open === "cancel" && (
            <>
              <DialogHeader>
                <DialogTitle>Cancel {jobsWord}?</DialogTitle>
                <DialogDescription>
                  Assigned techs are told the jobs are off their schedule. The
                  reason is kept on each job.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="bulk-reason">Reason</Label>
                <Textarea
                  id="bulk-reason"
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Customer sorted it themselves"
                />
              </div>
            </>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={run.isPending}
              onClick={() => setOpen(null)}
            >
              Back
            </Button>
            <Button
              variant={open === "cancel" ? "destructive" : "default"}
              disabled={
                run.isPending ||
                (open === "assign" && !techId) ||
                (open === "reschedule" && !date) ||
                (open === "cancel" && reason.trim().length < 3)
              }
              onClick={() => open && run.mutate(open)}
            >
              {run.isPending
                ? "Working…"
                : open === "cancel"
                  ? "Cancel jobs"
                  : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function BarButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof X;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 font-medium hover:bg-white/20"
    >
      <Icon className="h-4 w-4" /> {label}
    </button>
  );
}
