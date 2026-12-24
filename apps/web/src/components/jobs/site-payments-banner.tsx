"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote } from "lucide-react";
import api from "../../lib/api";
import { formatDateTime } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { toast } from "../ui/use-toast";
import { sitePaymentText, type SitePayment } from "./site-payment-text";

const errorText = (err: any, fallback: string) => err?.response?.data?.message || fallback;

/** Money taken on site that is not on an invoice yet. Renders nothing when there is none. */
export function SitePaymentsBanner({ jobId, hasInvoice, canceled, canEdit }: { jobId: string; hasInvoice: boolean; canceled: boolean; canEdit: boolean }) {
    const queryClient = useQueryClient();
    const { data = [], isError, refetch } = useQuery<SitePayment[]>({
        queryKey: ["job-site-payments", jobId],
        queryFn: () => api.get(`/payments/jobs/${jobId}/site-payments`).then((r) => r.data.data.payments),
    });
    const [removing, setRemoving] = useState<SitePayment | null>(null);
    const [reason, setReason] = useState("");

    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ["job-site-payments", jobId] });
        void queryClient.invalidateQueries({ queryKey: ["job", jobId] });
    };

    const remove = useMutation({
        mutationFn: (id: string) =>
            api.post(`/payments/jobs/${jobId}/site-payments/${id}/remove`, { reason: reason.trim() }),
        onSuccess: () => {
            toast({ title: "Payment removed" });
            setRemoving(null);
            setReason("");
            refresh();
        },
        onError: (err) => toast({ title: errorText(err, "Could not remove the payment"), variant: "destructive" }),
    });

    if (isError) {
        return (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-border p-4 text-sm">
                Could not check for money taken on site.
                <Button variant="outline" size="sm" onClick={() => void refetch()}>
                    Try again
                </Button>
            </div>
        );
    }
    if (data.length === 0) return null;

    return (
        <div role="status" className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
            <Banknote className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
            <ul className="min-w-0 flex-1 space-y-3">
                {data.map((payment) => (
                    <li key={payment.id}>
                        <SitePaymentRow
                            jobId={jobId}
                            payment={payment}
                            hasInvoice={hasInvoice}
                            canceled={canceled}
                            canEdit={canEdit}
                            onSaved={refresh}
                            onRemove={() => setRemoving(payment)}
                        />
                    </li>
                ))}
            </ul>

            <Dialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Remove this payment?</DialogTitle>
                        <DialogDescription>
                            Do this when it was recorded by mistake, paid back, or already recorded another way. It
                            stays in the job&apos;s history.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-1.5">
                        <Label htmlFor="site-payment-reason">Reason</Label>
                        <Input
                            id="site-payment-reason"
                            maxLength={500}
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                        />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setRemoving(null)}>
                            Keep it
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={() => removing && remove.mutate(removing.id)}
                            disabled={reason.trim().length < 3 || remove.isPending}
                        >
                            {remove.isPending ? "Removing…" : "Remove payment"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}

function SitePaymentRow({
    jobId,
    payment,
    hasInvoice,
    canceled,
    canEdit,
    onSaved,
    onRemove,
}: {
    jobId: string;
    payment: SitePayment;
    hasInvoice: boolean;
    canceled: boolean;
    canEdit: boolean;
    onSaved: () => void;
    onRemove: () => void;
}) {
    const [amount, setAmount] = useState("");
    const needsAmount = payment.amount === null;
    const typed = Number(amount);

    const attach = useMutation({
        mutationFn: () =>
            api.post(`/payments/jobs/${jobId}/site-payments/${payment.id}/attach`, needsAmount ? { amount: typed } : {}),
        onSuccess: (res) => {
            toast({ title: res.data.data.attached ? "Payment added to the invoice" : "Amount saved" });
            onSaved();
        },
        onError: (err) => toast({ title: errorText(err, "Could not add the payment"), variant: "destructive" }),
    });

    return (
        <>
            <p className="text-sm font-semibold">{sitePaymentText(payment)}</p>
            <p className="mt-0.5 text-xs text-amber-800">
                {formatDateTime(payment.takenAt)}
                {payment.reference ? ` · Ref ${payment.reference}` : ""}
            </p>
            {payment.note && <p className="mt-1 text-sm">{payment.note}</p>}
            {!hasInvoice && canceled && (
                <p className="mt-1 text-sm">
                    This job is cancelled. Pay the customer back and remove the payment here, or reopen the job and invoice it.
                </p>
            )}
            {!hasInvoice && !canceled && !needsAmount && (
                <p className="mt-1 text-sm">It is added when you make the invoice.</p>
            )}
            {canEdit && (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                    {needsAmount && (
                        <div className="w-36 space-y-1">
                            <Label htmlFor={`site-payment-amount-${payment.id}`} className="text-xs">
                                Amount taken (R)
                            </Label>
                            <Input
                                id={`site-payment-amount-${payment.id}`}
                                className="bg-background"
                                type="number"
                                step="0.01"
                                placeholder="0,00"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                            />
                        </div>
                    )}
                    {(needsAmount || hasInvoice) && (
                        <Button
                            size="sm"
                            onClick={() => attach.mutate()}
                            disabled={attach.isPending || (needsAmount && !(typed > 0))}
                        >
                            {attach.isPending ? "Saving…" : hasInvoice ? "Add to invoice" : "Save amount"}
                        </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={onRemove}>
                        Remove
                    </Button>
                </div>
            )}
        </>
    );
}
