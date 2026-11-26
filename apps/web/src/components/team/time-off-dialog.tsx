"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarOff, Loader2, Trash2 } from "lucide-react";
import api from "../../lib/api";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { toast } from "../ui/use-toast";

interface TimeOffItem {
    id: string;
    start: string;
    end: string;
    reason: string | null;
}

interface ClashingJob {
    id: string;
    title: string;
    scheduledStart: string | null;
}

const fmtDay = (iso: string) =>
    new Date(iso).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" });

/** Today as yyyy-mm-dd in local time, for the date inputs. */
const todayInput = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Book and remove a person's leave. Leave covers whole days (local time): from
 * the start of the first day to the end of the last. While it lasts they can't
 * be assigned work and dispatch sees them as "On leave".
 */
export function TimeOffDialog({
    person,
    open,
    onOpenChange,
}: {
    person: { id: string; name: string } | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const qc = useQueryClient();
    const [from, setFrom] = useState(todayInput());
    const [to, setTo] = useState(todayInput());
    const [reason, setReason] = useState("");
    const [clashing, setClashing] = useState<ClashingJob[]>([]);

    const list = useQuery<TimeOffItem[]>({
        queryKey: ["time-off", "user", person?.id],
        queryFn: () =>
            api
                .get("/time-off", { params: { userId: person!.id, from: new Date().toISOString() } })
                .then((r) => r.data.data.items),
        enabled: open && !!person,
    });

    const add = useMutation({
        mutationFn: () => {
            const start = new Date(`${from}T00:00:00`);
            const end = new Date(`${to}T00:00:00`);
            end.setDate(end.getDate() + 1); // through the end of the last day
            return api
                .post("/time-off", {
                    userId: person!.id,
                    start: start.toISOString(),
                    end: end.toISOString(),
                    reason: reason.trim() || undefined,
                })
                .then((r) => r.data.data as { clashingJobs: ClashingJob[] });
        },
        onSuccess: (data) => {
            setReason("");
            setClashing(data.clashingJobs ?? []);
            qc.invalidateQueries({ queryKey: ["time-off"] });
            toast({
                title: "Leave booked",
                description: data.clashingJobs?.length
                    ? `${data.clashingJobs.length} booked job${data.clashingJobs.length === 1 ? "" : "s"} still need a new tech.`
                    : undefined,
            });
        },
        onError: (e: any) =>
            toast({
                title: "Couldn't book leave",
                description: e?.response?.data?.message ?? "Please try again.",
                variant: "destructive",
            }),
    });

    const remove = useMutation({
        mutationFn: (id: string) => api.delete(`/time-off/${id}`),
        onSuccess: () => qc.invalidateQueries({ queryKey: ["time-off"] }),
    });

    const invalidRange = !from || !to || to < from;

    return (
        <Dialog
            open={open}
            onOpenChange={(o) => {
                if (!o) setClashing([]);
                onOpenChange(o);
            }}
        >
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <CalendarOff className="h-5 w-5" /> Leave: {person?.name}
                    </DialogTitle>
                    <DialogDescription>
                        They can&apos;t be booked while on leave, and dispatch sees them as &ldquo;On leave&rdquo;.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                            <Label htmlFor="leave-from">First day</Label>
                            <Input id="leave-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="leave-to">Last day</Label>
                            <Input id="leave-to" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
                        </div>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="leave-reason">Reason (optional)</Label>
                        <Input
                            id="leave-reason"
                            placeholder="Annual leave, sick, training…"
                            value={reason}
                            maxLength={200}
                            onChange={(e) => setReason(e.target.value)}
                        />
                    </div>
                    <Button className="w-full" disabled={invalidRange || add.isPending} onClick={() => add.mutate()}>
                        {add.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Book leave
                    </Button>
                </div>

                {clashing.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                        <div className="font-medium text-amber-900">Reassign these jobs:</div>
                        <ul className="mt-1 space-y-0.5">
                            {clashing.map((j) => (
                                <li key={j.id}>
                                    <Link href={`/jobs/${j.id}`} className="text-blue-700 hover:underline">
                                        {j.title}
                                    </Link>
                                    {j.scheduledStart && (
                                        <span className="ml-1 text-xs text-amber-800">{fmtDay(j.scheduledStart)}</span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Current and upcoming
                    </div>
                    {list.isLoading ? (
                        <p className="text-sm text-muted-foreground">Loading…</p>
                    ) : (list.data ?? []).length === 0 ? (
                        <p className="text-sm text-muted-foreground">No leave booked.</p>
                    ) : (
                        <ul className="divide-y rounded-lg border">
                            {list.data!.map((l) => {
                                const lastDay = new Date(new Date(l.end).getTime() - 1);
                                return (
                                    <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                                        <div>
                                            <div className="font-medium">
                                                {fmtDay(l.start)}
                                                {fmtDay(l.start) !== fmtDay(lastDay.toISOString())
                                                    ? ` – ${fmtDay(lastDay.toISOString())}`
                                                    : ""}
                                            </div>
                                            {l.reason && <div className="text-xs text-muted-foreground">{l.reason}</div>}
                                        </div>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            aria-label="Remove leave"
                                            disabled={remove.isPending}
                                            onClick={() => remove.mutate(l.id)}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
