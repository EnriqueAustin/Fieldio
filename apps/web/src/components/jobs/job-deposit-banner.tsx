"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { HandCoins } from "lucide-react";
import api from "../../lib/api";
import { depositState, type QuoteDeposit } from "../../lib/deposit";
import { cn, formatZAR } from "../../lib/utils";

type JobDeposit = QuoteDeposit & { estimateId: string; quoteNumber: string };

function bannerText(deposit: JobDeposit): { title: string; detail: string } | null {
    switch (depositState(deposit)) {
        case "TO_REFUND":
            return {
                title: `Deposit of ${formatZAR(deposit.toRefund)} to refund`,
                detail: "This job is cancelled. Pay the customer back and record the refund on the quote, or reopen the job and invoice it.",
            };
        case "NOT_PAID":
            return { title: `Deposit of ${formatZAR(deposit.due)} not paid`, detail: "The customer can pay it from their quote link." };
        case "PART_PAID":
            return deposit.payable
                ? { title: `${formatZAR(deposit.due)} of the deposit not paid`, detail: `${formatZAR(deposit.paid)} is in.` }
                : null;
        case "PAID":
            return deposit.payable
                ? { title: `Deposit of ${formatZAR(deposit.paid)} paid`, detail: "It is taken off when you make the invoice." }
                : null;
        default:
            return null;
    }
}

/** Where the quote's deposit stands, until the job is invoiced. Renders nothing when there is none. */
export function JobDepositBanner({ jobId }: { jobId: string }) {
    const { data } = useQuery<JobDeposit | null>({
        queryKey: ["job-deposit", jobId],
        queryFn: () => api.get(`/finance/jobs/${jobId}/deposit`).then((r) => r.data.data.deposit),
    });
    const text = data && bannerText(data);
    if (!data || !text) return null;
    const settled = depositState(data) === "PAID";

    return (
        <div
            role="status"
            className={cn(
                "flex gap-3 rounded-xl border p-4",
                settled ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900",
            )}
        >
            <HandCoins className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
            <div className="min-w-0">
                <p className="text-sm font-semibold">{text.title}</p>
                <p className="mt-0.5 text-sm">{text.detail}</p>
                <Link href={`/estimates/${data.estimateId}`} className="mt-1 inline-block text-sm font-medium underline underline-offset-2">
                    Open quote {data.quoteNumber}
                </Link>
            </div>
        </div>
    );
}
