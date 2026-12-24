"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useCan } from "../../lib/permissions";
import { depositState, type DepositPayment, type DepositState, type QuoteDeposit } from "../../lib/deposit";
import { cn, formatDate, formatZAR } from "../../lib/utils";
import { RecordPaymentDialog } from "../invoices/record-payment-dialog";
import { RefundDialog, type RefundTarget } from "../invoices/refund-dialog";
import { ReversePaymentDialog } from "../invoices/reverse-payment-dialog";
import { Button } from "../ui/button";

const METHOD_LABELS: Record<string, string> = {
    CASH: "Cash", CHECK: "Cheque", EFT: "EFT", CARD: "Card", PAYFAST: "PayFast", OTHER: "Other",
};

const STATE_PILL: Record<DepositState, { text: string; className: string }> = {
    TO_REFUND: { text: "To refund", className: "bg-rose-50 text-rose-700 ring-rose-200" },
    PAID: { text: "Paid", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
    PART_PAID: { text: "Part paid", className: "bg-amber-50 text-amber-700 ring-amber-200" },
    NOT_PAID: { text: "Not paid", className: "bg-amber-50 text-amber-700 ring-amber-200" },
    CLOSED: { text: "Not due", className: "bg-slate-50 text-slate-600 ring-slate-200" },
};

interface Props {
    estimateId: string;
    status: string;
    deposit: QuoteDeposit;
}

/** The deposit asked for on a quote, what came in, and what the office can do with it. */
export function DepositCard({ estimateId, status, deposit }: Props) {
    const qc = useQueryClient();
    const canBill = useCan("manageBilling");
    const canRecord = useCan("recordDeposit");
    const [recording, setRecording] = useState(false);
    const [refunding, setRefunding] = useState<RefundTarget | null>(null);
    const [reversing, setReversing] = useState<DepositPayment | null>(null);

    const pill = STATE_PILL[depositState(deposit)];
    const signedOrDeclined = status === "APPROVED" || status === "DECLINED";
    const invoiceId = deposit.payments.find((p) => p.invoiceId)?.invoiceId;
    const takesMoney = deposit.payable || status === "SENT";
    const refresh = () => qc.invalidateQueries({ queryKey: ["estimate", estimateId] });

    return (
        <section aria-labelledby="deposit-heading" className="surface-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-slate-50/70 px-5 py-2">
                <div className="flex items-center gap-2">
                    <h2 id="deposit-heading" className="text-sm font-medium">Deposit</h2>
                    <span className={cn("status-pill", pill.className)}>{pill.text === "Not due" && !signedOrDeclined ? "Not due yet" : pill.text}</span>
                </div>
                {canRecord && takesMoney && deposit.due > 0 && (
                    <Button size="sm" onClick={() => setRecording(true)}>
                        Record deposit
                    </Button>
                )}
            </div>

            <dl className="grid grid-cols-3 gap-3 px-5 py-4 text-sm">
                <Figure label={`Requested${deposit.percent != null ? ` (${deposit.percent}%)` : ""}`} value={deposit.amount} />
                <Figure label="Received" value={deposit.paid} />
                <Figure label="Still due" value={takesMoney ? deposit.due : 0} />
            </dl>

            <p className="px-5 pb-4 text-sm text-muted-foreground">
                {deposit.toRefund > 0 ? (
                    <span className="text-rose-700">
                        This work is not going ahead. Pay {formatZAR(deposit.toRefund)} back to the customer, then record the
                        refund here. To keep part of it, reopen the job and invoice a cancellation fee. If the
                        work is going ahead after all, re-send the quote or reopen the job.
                    </span>
                ) : invoiceId ? (
                    <>
                        Taken off the job&apos;s invoice.{" "}
                        <Link href={`/invoices/${invoiceId}`} className="font-medium text-blue-600 hover:underline">
                            View invoice
                        </Link>
                    </>
                ) : deposit.paid > 0 ? (
                    "Held until the job is invoiced, then taken off that invoice."
                ) : deposit.payable ? (
                    "The customer can pay this from their quote link."
                ) : status === "APPROVED" ? (
                    "The job went to invoice or was cancelled, so the deposit is no longer asked for."
                ) : status === "DECLINED" ? (
                    "The quote was declined, so nothing is due."
                ) : (
                    "The customer is asked for this once they sign the quote."
                )}
            </p>

            {deposit.payments.length > 0 && (
                <ul className="divide-y divide-border/60 border-t border-border/60">
                    {deposit.payments.map((p) => {
                        const left = Math.round((p.amount - p.refunded) * 100) / 100;
                        const method = METHOD_LABELS[p.method] ?? p.method;
                        return (
                            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 text-sm">
                                <div className="min-w-0">
                                    <p className="font-medium">
                                        {method} <span className="tabular-nums">{formatZAR(p.amount)}</span>
                                    </p>
                                    <p className="break-words text-xs text-muted-foreground">
                                        {[formatDate(p.paidAt), p.reference, p.refunded > 0 && `${formatZAR(p.refunded)} refunded`]
                                            .filter(Boolean)
                                            .join(" · ")}
                                    </p>
                                </div>
                                {canBill && left > 0 && (!p.invoiceId || deposit.toRefund > 0) && (
                                    <div className="flex gap-1">
                                        <Button
                                            size="sm"
                                            variant={deposit.toRefund > 0 ? "outline" : "ghost"}
                                            onClick={() =>
                                                setRefunding({
                                                    kind: "payment",
                                                    id: p.id,
                                                    label: `the ${method} deposit of ${formatZAR(p.amount)}`,
                                                    available: left,
                                                    // Nothing is billed yet, so a refund reopens no invoice.
                                                    surplus: left,
                                                })
                                            }
                                        >
                                            Refund
                                        </Button>
                                        {p.refunded === 0 && (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                className="text-rose-600 hover:text-rose-700"
                                                onClick={() => setReversing(p)}
                                            >
                                                Reverse
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            <RecordPaymentDialog
                kind="deposit"
                targetId={estimateId}
                balance={deposit.due}
                open={recording}
                onOpenChange={setRecording}
            />
            <RefundDialog
                target={refunding}
                onClose={() => {
                    setRefunding(null);
                    void refresh();
                }}
            />
            <ReversePaymentDialog
                kind="deposit"
                targetId={estimateId}
                paymentId={reversing?.id ?? null}
                amount={reversing?.amount ?? 0}
                method={METHOD_LABELS[reversing?.method ?? ""] ?? "payment"}
                open={!!reversing}
                onOpenChange={(open) => !open && setReversing(null)}
            />
        </section>
    );
}

function Figure({ label, value }: { label: string; value: number }) {
    return (
        <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{formatZAR(value)}</dd>
        </div>
    );
}
