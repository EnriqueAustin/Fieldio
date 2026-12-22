"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import { ArrowUpRight, FileSignature } from "lucide-react";
import api from "../../lib/api";
import { socket } from "../../lib/socket";
import { cn } from "../../lib/utils";
import { EmptyState } from "../dashboard/shared";

interface QuoteRequest {
    jobId: string;
    jobTitle: string;
    customerName: string;
    message: string;
    requestedAt: string;
    requestedBy: string;
}

const KEY = ["quote-requests"] as const;

function useQuoteRequests(jobId?: string) {
    const queryClient = useQueryClient();
    useEffect(() => {
        const refresh = () => void queryClient.invalidateQueries({ queryKey: KEY });
        socket.on("job:note:added", refresh);
        return () => {
            socket.off("job:note:added", refresh);
        };
    }, [queryClient]);

    return useQuery<QuoteRequest[]>({
        queryKey: [...KEY, jobId ?? "all"],
        queryFn: () =>
            api
                .get("/schedule/quote-requests", { params: jobId ? { jobId } : undefined })
                .then((r) => r.data.data.requests),
        refetchInterval: 60_000,
    });
}

const ago = (iso: string) => `${formatDistanceToNowStrict(new Date(iso))} ago`;

/** Shown at the top of a job the technician asked the office to quote. Renders nothing otherwise. */
export function JobQuoteRequestBanner({ jobId }: { jobId: string }) {
    const { data } = useQuoteRequests(jobId);
    const request = data?.[0];
    if (!request) return null;
    return (
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900" role="status">
            <FileSignature className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
            <div className="min-w-0">
                <p className="text-sm font-semibold">Quote requested from site</p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{request.message}</p>
                <p className="mt-1 text-xs text-amber-800">
                    {request.requestedBy} · {ago(request.requestedAt)} · no quote raised yet
                </p>
            </div>
        </div>
    );
}

/** Today-page queue of site quote requests still waiting on the office. */
export function QuoteRequestsCard({ className }: { className?: string }) {
    const { data, isLoading } = useQuoteRequests();
    const requests = data ?? [];

    return (
        <div className={cn("surface-card overflow-hidden", className)}>
            <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
                <div>
                    <h3 className="font-semibold">Quotes to prepare</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                        Technicians asked for these from site
                    </p>
                </div>
                {requests.length > 0 && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                        {requests.length}
                    </span>
                )}
            </div>
            {isLoading ? (
                <div className="h-24 animate-pulse bg-slate-50" />
            ) : requests.length === 0 ? (
                <EmptyState
                    icon={FileSignature}
                    title="No site quote requests"
                    hint="When a technician asks for a quote, it shows up here until one is raised."
                />
            ) : (
                <ul className="max-h-[360px] divide-y divide-border/60 overflow-y-auto">
                    {requests.slice(0, 8).map((r) => (
                        <li key={r.jobId}>
                            <Link
                                href={`/jobs/${r.jobId}`}
                                className="flex items-center gap-3 px-6 py-3 transition hover:bg-slate-50/70"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium">
                                        {r.customerName ? `${r.customerName} · ` : ""}
                                        {r.jobTitle}
                                    </p>
                                    <p className="truncate text-xs text-muted-foreground">
                                        {r.requestedBy} · {ago(r.requestedAt)} · {r.message}
                                    </p>
                                </div>
                                <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
            {requests.length > 8 && (
                <div className="border-t border-border/60 px-6 py-3 text-xs text-muted-foreground">
                    Showing 8 of {requests.length}.
                </div>
            )}
        </div>
    );
}
