"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import api from "../../lib/api";
import { apiMessage } from "../../lib/utils";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { Switch } from "../ui/switch";

interface Preferences {
    enabled: boolean;
    sendToMe: boolean;
    email: string | null;
}

type Preview = { sent: true; email: string } | { sent: false; reason: string };

const QUERY_KEY = ["owner-summary"];

export function WeeklySummaryCard() {
    const qc = useQueryClient();
    const { data, isError } = useQuery({
        queryKey: QUERY_KEY,
        queryFn: () => api.get("/owner-summary").then((r) => r.data.data as Preferences),
    });
    const save = useMutation({
        meta: { inlineError: true },
        mutationFn: (change: Partial<Pick<Preferences, "enabled" | "sendToMe">>) =>
            api.put("/owner-summary", change).then((r) => r.data.data as Preferences),
        onSuccess: (saved) => qc.setQueryData(QUERY_KEY, saved),
    });
    const preview = useMutation({
        meta: { inlineError: true },
        mutationFn: () => api.post("/owner-summary/preview").then((r) => r.data.data as Preview),
    });

    const failure = save.error ?? preview.error;

    return (
        <Card className="surface-card">
            <CardHeader>
                <CardTitle>Your weekly summary</CardTitle>
                <CardDescription>
                    An email every Monday at 07:00 with last week&apos;s money in, unpaid invoices and jobs done. Only owners get it.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <label className="flex items-start gap-3">
                    <Switch
                        checked={data?.enabled ?? false}
                        disabled={!data || save.isPending}
                        onCheckedChange={(enabled) => save.mutate({ enabled })}
                    />
                    <span>
                        <span className="block font-medium">Email the owners every Monday</span>
                        <span className="block text-xs text-muted-foreground">Off until you turn it on. This switch is for every owner.</span>
                    </span>
                </label>
                <label className="flex items-start gap-3">
                    <Switch
                        checked={data?.sendToMe ?? false}
                        disabled={!data?.enabled || save.isPending}
                        onCheckedChange={(sendToMe) => save.mutate({ sendToMe })}
                    />
                    <span>
                        <span className="block font-medium">Send it to me</span>
                        <span className="block break-words text-xs text-muted-foreground">
                            {data?.email ? `Goes to ${data.email}. ` : ""}Turning this off leaves the other owners&apos; emails on.
                        </span>
                    </span>
                </label>
                <div className="flex flex-wrap items-center gap-3">
                    <Button type="button" variant="outline" disabled={!data || preview.isPending} onClick={() => preview.mutate()}>
                        {preview.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Send me a preview
                    </Button>
                    {preview.data && (
                        <p role="status" className="text-sm text-muted-foreground">
                            {preview.data.sent ? `Sent to ${preview.data.email}.` : preview.data.reason}
                        </p>
                    )}
                </div>
                {isError && <p className="text-sm text-rose-600">Could not load your weekly summary settings.</p>}
                {failure && <p className="text-sm text-rose-600">{apiMessage(failure, "Could not save that. Try again.")}</p>}
            </CardContent>
        </Card>
    );
}
