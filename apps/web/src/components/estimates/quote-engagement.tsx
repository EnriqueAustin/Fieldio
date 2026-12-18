"use client";

import { useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { cn } from "../../lib/utils";

export const DECLINE_REASONS = [
  { value: "TOO_EXPENSIVE", label: "Too expensive" },
  { value: "CHOSE_SOMEONE_ELSE", label: "Went with someone else" },
  { value: "NOT_NEEDED", label: "No longer needed" },
  { value: "TIMING", label: "Bad timing" },
  { value: "OTHER", label: "Other reason" },
] as const;

export function declineReasonLabel(reason: string | null | undefined) {
  return DECLINE_REASONS.find((r) => r.value === reason)?.label ?? null;
}

export interface QuoteEngagement {
  status: string;
  sentAt?: string | null;
  firstViewedAt?: string | null;
  lastViewedAt?: string | null;
  viewCount?: number | null;
  declineReason?: string | null;
  declineNote?: string | null;
}

function ago(d: string) {
  return `${formatDistanceToNowStrict(new Date(d))} ago`;
}

/** One-line "has the customer opened it" note; null when the quote isn't waiting on them. */
export function QuoteViewedNote({
  quote,
  className,
}: {
  quote: QuoteEngagement;
  className?: string;
}) {
  if (quote.status !== "SENT" && !quote.firstViewedAt) return null;
  const views = quote.viewCount ?? 0;
  if (!quote.lastViewedAt || views === 0) {
    if (quote.status !== "SENT") return null;
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 text-amber-700",
          className,
        )}
      >
        <EyeOff className="h-3 w-3" aria-hidden />
        Not opened{quote.sentAt ? ` · sent ${ago(quote.sentAt)}` : ""}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-emerald-700",
        className,
      )}
    >
      <Eye className="h-3 w-3" aria-hidden />
      Viewed {views === 1 ? "once" : `${views}×`} · last{" "}
      {ago(quote.lastViewedAt)}
    </span>
  );
}

export function DeclineQuoteDialog({
  open,
  onOpenChange,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onConfirm: (why: { reason?: string; note?: string }) => void;
}) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setReason("");
          setNote("");
        }
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Decline quote</DialogTitle>
          <DialogDescription>
            Record why the customer said no, so you can spot patterns later.
          </DialogDescription>
        </DialogHeader>
        <div
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          role="radiogroup"
          aria-label="Reason"
        >
          {DECLINE_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              role="radio"
              aria-checked={reason === r.value}
              onClick={() => setReason(reason === r.value ? "" : r.value)}
              className={cn(
                "rounded-md border px-3 py-2 text-left text-sm transition",
                reason === r.value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border hover:bg-muted",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          <Label htmlFor="decline-note">Note (optional)</Label>
          <textarea
            id="decline-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            rows={3}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() =>
              onConfirm({
                reason: reason || undefined,
                note: note.trim() || undefined,
              })
            }
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Decline quote
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
