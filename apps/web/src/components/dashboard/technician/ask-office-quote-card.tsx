"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, FileText } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { Button } from "../../ui/button";
import { Textarea } from "../../ui/textarea";
import { toast } from "../../ui/use-toast";
import { OFFLINE_KEYS, type NoteKind } from "../../../lib/offline-mutations";
import type { TechnicianJob } from "./types";

/** Shown instead of the quote builder when field quoting is off: the tech flags
 *  the job for the office, who quote it. Offline-queued like any job note. */
export function AskOfficeQuoteCard({ job }: { job: TechnicianJob }) {
    const [open, setOpen] = useState(false);
    const [detail, setDetail] = useState("");
    const alreadyAsked = job.notes.some((n) => n.kind === "quote_request");

    const requestMutation = useMutation<unknown, any, { jobId: string; message: string; kind: NoteKind }>({
        mutationKey: OFFLINE_KEYS.note,
        onError: () => {
            toast({ title: "Request not sent", description: "Please try again.", variant: "destructive" });
        },
    });

    const send = () => {
        const message = detail.trim() || "Customer would like a quote";
        requestMutation.mutate({ jobId: job.id, message, kind: "quote_request" });
        setDetail("");
        setOpen(false);
        toast({ title: "Office asked for a quote", description: "They'll send it to the customer." });
    };

    return (
        <Card>
            <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                    <FileText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    Need a quote?
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                    Quotes come from the office. Tell them what the customer needs and they&apos;ll send it.
                </p>
                {alreadyAsked && !open && (
                    <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                        <Check className="h-4 w-4" aria-hidden="true" />
                        Quote requested
                    </p>
                )}
                {open ? (
                    <div className="space-y-2">
                        <label htmlFor={`quote-detail-${job.id}`} className="text-sm font-medium">
                            What should the quote cover?
                        </label>
                        <Textarea
                            id={`quote-detail-${job.id}`}
                            value={detail}
                            onChange={(e) => setDetail(e.target.value)}
                            maxLength={2000}
                            placeholder="e.g. Replace 150L geyser, add drip tray and vacuum breakers"
                            className="text-base"
                        />
                        <div className="flex gap-2">
                            <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => setOpen(false)}>
                                Cancel
                            </Button>
                            <Button type="button" className="h-11 flex-1" onClick={send}>
                                Send to office
                            </Button>
                        </div>
                    </div>
                ) : (
                    <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setOpen(true)}>
                        {alreadyAsked ? "Ask again" : "Ask the office for a quote"}
                    </Button>
                )}
            </CardContent>
        </Card>
    );
}
