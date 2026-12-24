"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import api from "../../lib/api";
import type { ClosedDate } from "../../lib/company-settings";
import { formatDate } from "../../lib/utils";
import { useCompanySettings } from "../dashboard/technician/use-company-settings";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

export function ClosedDatesCard() {
    const queryClient = useQueryClient();
    const { settings, isLoading } = useCompanySettings();
    const [date, setDate] = useState("");
    const [reason, setReason] = useState("");
    const closedDates = settings?.closedDates ?? [];
    const alreadyListed = closedDates.some((c) => c.date === date);

    const save = useMutation({
        meta: { inlineError: true },
        mutationFn: (next: ClosedDate[]) => api.patch("/company/me", { settings: { closedDates: next } }),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: ["company-settings"] }),
    });

    const add = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!date || alreadyListed) return;
        try {
            await save.mutateAsync([...closedDates, { date, reason: reason.trim() || null }]);
            setDate("");
            setReason("");
        } catch {
            // Shown from save.error below.
        }
    };

    const error = save.error as { response?: { data?: { message?: string } } } | null;

    return (
        <Card className="surface-card">
            <CardContent className="p-6 space-y-4">
                <div>
                    <h4 className="text-base font-medium">Closed dates</h4>
                    <p className="text-sm text-muted-foreground">
                        Public holidays, the December shutdown and other days you don&apos;t work. Customers
                        can&apos;t book these days, and the dispatch board warns before a job is put on one.
                    </p>
                </div>

                <form onSubmit={add} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="space-y-1">
                        <Label htmlFor="closed-date">Date</Label>
                        <Input
                            id="closed-date"
                            type="date"
                            className="w-full sm:w-44"
                            value={date}
                            onChange={(e) => setDate(e.target.value)}
                            required
                        />
                    </div>
                    <div className="space-y-1 sm:flex-1">
                        <Label htmlFor="closed-reason">Reason (optional)</Label>
                        <Input
                            id="closed-reason"
                            value={reason}
                            maxLength={80}
                            placeholder="Day of Goodwill"
                            onChange={(e) => setReason(e.target.value)}
                        />
                    </div>
                    <Button type="submit" disabled={!settings || !date || alreadyListed || save.isPending}>
                        {save.isPending ? "Saving..." : "Add date"}
                    </Button>
                </form>
                {alreadyListed && !save.isPending && (
                    <p className="text-sm text-muted-foreground">That date is already on the list.</p>
                )}
                {error && (
                    <p role="alert" className="text-sm text-destructive">
                        {error.response?.data?.message ?? "Could not save closed dates."}
                    </p>
                )}

                {closedDates.length > 0 ? (
                    <ul className="divide-y rounded-md border">
                        {closedDates.map((c) => (
                            <li key={c.date} className="flex items-center justify-between gap-3 px-3 py-2">
                                <div className="min-w-0 text-sm">
                                    <span className="font-medium">{formatDate(`${c.date}T00:00:00`)}</span>
                                    {c.reason && (
                                        <span className="ml-2 break-words text-muted-foreground">{c.reason}</span>
                                    )}
                                </div>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Remove ${formatDate(`${c.date}T00:00:00`)}`}
                                    disabled={save.isPending}
                                    onClick={() => save.mutate(closedDates.filter((x) => x.date !== c.date))}
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    !isLoading && <p className="text-sm text-muted-foreground">No closed dates yet.</p>
                )}
            </CardContent>
        </Card>
    );
}
