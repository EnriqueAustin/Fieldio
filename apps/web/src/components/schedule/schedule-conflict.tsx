"use client";

import { useCallback, useState } from "react";
import { isAxiosError } from "axios";
import api from "../../lib/api";
import { Button } from "../ui/button";
import { describeConflict, type ScheduleConflict, type ScheduleConflictInfo } from "./conflict-text";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { toast } from "../ui/use-toast";

interface ScheduleWarning {
    code: string;
    message: string;
}

/** Holiday / closed-day / out-of-hours notes from a saved booking; the booking itself is never blocked. */
export function showScheduleWarnings(response: { data?: { data?: { warnings?: ScheduleWarning[] } } }) {
    const warnings = response.data?.data?.warnings ?? [];
    if (warnings.length === 0) return;
    toast({ title: "Saved, but check the time", description: warnings.map((w) => w.message).join(" ") });
}

/** The 409 body of a double-booking the office may override; null for any other error. */
export function getScheduleConflict(err: unknown): ScheduleConflictInfo | null {
    if (!isAxiosError(err) || err.response?.status !== 409) return null;
    const data = err.response.data as
        | { code?: string; canOverride?: boolean; message?: string; conflicts?: ScheduleConflict[] }
        | undefined;
    if (data?.code !== "SCHEDULE_CONFLICT" || !data.canOverride) return null;
    return { message: data.message ?? "Already booked", conflicts: data.conflicts ?? [] };
}

/** Resolves true when the dispatcher chose to double-book anyway. */
export type ConfirmOverlap = (info: ScheduleConflictInfo) => Promise<boolean>;

export function useOverlapConfirm() {
    const [pending, setPending] = useState<{ info: ScheduleConflictInfo; resolve: (ok: boolean) => void } | null>(null);

    const confirmOverlap = useCallback<ConfirmOverlap>(
        (info) => new Promise<boolean>((resolve) => setPending({ info, resolve })),
        []
    );

    const settle = (ok: boolean) => {
        pending?.resolve(ok);
        setPending(null);
    };

    const overlapDialog = (
        <Dialog open={!!pending} onOpenChange={(open) => !open && settle(false)}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Double-book anyway?</DialogTitle>
                    <DialogDescription>
                        {pending ? describeConflict(pending.info) : ""} Both jobs will stay on the schedule.
                    </DialogDescription>
                </DialogHeader>
                <DialogFooter className="gap-2 sm:gap-0">
                    <Button variant="outline" onClick={() => settle(false)}>
                        Cancel
                    </Button>
                    <Button onClick={() => settle(true)}>Book anyway</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );

    return { confirmOverlap, overlapDialog };
}


/**
 * PATCH a job's schedule. On an overridable double-booking, asks the dispatcher
 * and retries once with `allowOverlap`; "declined" means they chose not to.
 */
export async function patchJobSchedule(
    jobId: string,
    payload: Record<string, unknown>,
    confirmOverlap: ConfirmOverlap,
    onSaved?: (job: any) => void
): Promise<"saved" | "declined"> {
    const save = async (body: Record<string, unknown>) => {
        const res = await api.patch(`/schedule/jobs/${jobId}`, body);
        showScheduleWarnings(res);
        if (res.data?.data?.job) onSaved?.(res.data.data.job);
        return "saved" as const;
    };
    try {
        return await save(payload);
    } catch (err) {
        const conflict = getScheduleConflict(err);
        if (!conflict) throw err;
        if (!(await confirmOverlap(conflict))) return "declined";
        return save({ ...payload, allowOverlap: true });
    }
}
