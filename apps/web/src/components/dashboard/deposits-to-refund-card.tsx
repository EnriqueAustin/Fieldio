"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "../../lib/api";
import { formatZAR } from "../../lib/utils";

interface DepositToRefund {
    estimateId: string;
    quoteNumber: string;
    customerName: string | null;
    amount: number;
}

/** Deposits held for work that was declined, cancelled or never accepted. Renders nothing when there are none. */
export function DepositsToRefundCard() {
    const { data = [] } = useQuery<DepositToRefund[]>({
        queryKey: ["deposits-to-refund"],
        queryFn: () => api.get("/finance/deposits/to-refund").then((r) => r.data.data.deposits),
        refetchInterval: 120_000,
    });
    if (data.length === 0) return null;

    return (
        <section aria-labelledby="deposits-to-refund" className="surface-card overflow-hidden">
            <div className="border-b border-border/60 px-6 py-4">
                <h3 id="deposits-to-refund" className="font-semibold">Deposits to refund</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">The quote was declined or expired, or the job cancelled</p>
            </div>
            <ul className="divide-y divide-border/60">
                {data.map((d) => (
                    <li key={d.estimateId}>
                        <Link
                            href={`/estimates/${d.estimateId}`}
                            className="flex items-center gap-3 px-6 py-3 transition hover:bg-slate-50/70"
                        >
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium">{d.customerName ?? "Customer"}</p>
                                <p className="text-xs text-muted-foreground">Quote {d.quoteNumber}</p>
                            </div>
                            <span className="shrink-0 text-sm font-semibold tabular-nums">{formatZAR(d.amount)}</span>
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
}
