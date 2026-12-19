"use client";

import { useState } from "react";
import { CloudRain, HelpCircle, MoreHorizontal, Package, UserX } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../ui/dialog";
import type { PauseInput, PauseReason } from "../../../lib/offline-mutations";

const REASONS: { value: PauseReason; label: string; icon: typeof Package }[] = [
    { value: "WAITING_PARTS", label: "Waiting for parts", icon: Package },
    { value: "CUSTOMER_NOT_AVAILABLE", label: "Customer not available", icon: UserX },
    { value: "NEED_HELP", label: "Need help", icon: HelpCircle },
    { value: "WEATHER", label: "Weather", icon: CloudRain },
    { value: "OTHER", label: "Other", icon: MoreHorizontal },
];

interface PauseReasonSheetProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onPause: (pause: PauseInput | undefined) => void;
}

/** One-tap reason picker shown before a job is paused; the office sees the reason. */
export function PauseReasonSheet({ open, onOpenChange, onPause }: PauseReasonSheetProps) {
    const [note, setNote] = useState("");

    const submit = (reason?: PauseReason) => {
        const trimmed = note.trim();
        onPause(reason ? { reason, ...(trimmed ? { note: trimmed } : {}) } : undefined);
        setNote("");
        onOpenChange(false);
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            {/* No auto-focus: focusing the note field would pop the phone keyboard over the reasons. */}
            <DialogContent
                onOpenAutoFocus={(e) => e.preventDefault()}
                className="bottom-0 top-auto max-h-[90dvh] translate-y-0 gap-3 overflow-y-auto rounded-t-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] data-[state=closed]:slide-out-to-top-[100%] data-[state=open]:slide-in-from-top-[100%] sm:bottom-auto sm:top-[50%] sm:translate-y-[-50%] sm:rounded-lg sm:p-6"
            >
                <DialogHeader className="text-left">
                    <DialogTitle>Why are you pausing?</DialogTitle>
                    <DialogDescription>Your clock stops. The office sees the reason on the job.</DialogDescription>
                </DialogHeader>

                <label className="grid gap-1.5 text-sm font-medium">
                    Detail for the office (optional)
                    <input
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={500}
                        placeholder="e.g. 22mm elbow, back after lunch"
                        className="h-12 rounded-xl border border-input bg-background px-3 text-base font-normal placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                </label>

                <div className="grid gap-2">
                    {REASONS.map(({ value, label, icon: Icon }) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => submit(value)}
                            className="flex min-h-[56px] w-full items-center gap-3 rounded-xl border border-border bg-background px-4 text-left text-base font-medium transition hover:bg-muted active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            {label}
                        </button>
                    ))}
                </div>

                <button
                    type="button"
                    onClick={() => submit()}
                    className="min-h-[44px] text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
                >
                    Pause without a reason
                </button>
            </DialogContent>
        </Dialog>
    );
}
