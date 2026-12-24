"use client";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2 } from "lucide-react";
import api from "../../lib/api";
import { formatZAR } from "../../lib/utils";
import { useToast } from "../../hooks/use-toast";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

const METHODS = [
    { value: "EFT", label: "EFT" },
    { value: "CASH", label: "Cash" },
    { value: "CARD", label: "Card" },
] as const;

export type RefundTarget = {
    kind: "payment" | "credit-note";
    id: string;
    /** Shown to the user, e.g. "the EFT payment of R 500,00" or "credit note CN-00004". */
    label: string;
    /** Most that can still be handed back. */
    available: number;
    /** The part of a payment refund that would come out of an overpayment rather than reopen the invoice. */
    surplus?: number;
};

/** Records a refund the office has paid or is about to pay. It never moves money itself. */
export function RefundDialog({ target, onClose }: { target: RefundTarget | null; onClose: () => void }) {
    const qc = useQueryClient();
    const { toast } = useToast();
    const [amount, setAmount] = useState("");
    const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("EFT");
    const [reference, setReference] = useState("");
    const [reason, setReason] = useState("");
    // One key per opened dialog, reused on retry, so a double tap records one refund.
    const [idemKey, setIdemKey] = useState("");

    const targetId = target?.id;
    const available = target?.available ?? 0;
    useEffect(() => {
        if (!targetId) return;
        setAmount(available.toFixed(2));
        setMethod("EFT");
        setReference("");
        setReason("");
        setIdemKey(crypto.randomUUID());
    }, [targetId, available]);

    const value = Math.round(Number(amount) * 100) / 100;
    const tooMuch = value > available;
    const reopens = target?.kind === "payment" ? Math.max(0, value - (target.surplus ?? 0)) : 0;

    const refund = useMutation({
        mutationFn: () =>
            api.post(
                target?.kind === "payment" ? `/payments/${targetId}/refund` : `/credit-notes/${targetId}/refund`,
                { amount: value, method, reason: reason.trim(), reference: reference.trim() || undefined },
                { headers: { "Idempotency-Key": idemKey } }
            ),
        onSuccess: () => {
            for (const key of ["invoice", "invoices", "credit-notes", "customer-timeline", "deposits-to-refund"]) {
                qc.invalidateQueries({ queryKey: [key] });
            }
            onClose();
            toast({ title: "Refund recorded", description: `${formatZAR(value)} by ${METHODS.find((m) => m.value === method)?.label}.` });
        },
        onError: (e: { response?: { data?: { message?: string } } }) =>
            toast({
                title: "Could not record refund",
                description: e.response?.data?.message ?? "Please try again.",
                variant: "destructive",
            }),
    });

    return (
        <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Record refund</DialogTitle>
                    <DialogDescription>
                        Money handed back from {target?.label}. This only records the refund: pay the customer
                        from your bank, till or card machine.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                            <Label htmlFor="refund-amount">Amount (ZAR)</Label>
                            <Input
                                id="refund-amount"
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.01"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                aria-describedby="refund-available"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="refund-method">Method</Label>
                            <Select value={method} onValueChange={(v) => setMethod(v as typeof method)}>
                                <SelectTrigger id="refund-method">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {METHODS.map((m) => (
                                        <SelectItem key={m.value} value={m.value}>
                                            {m.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                    <p id="refund-available" className={`text-xs ${tooMuch ? "text-destructive" : "text-muted-foreground"}`}>
                        Up to {formatZAR(available)} can be refunded.
                    </p>
                    {reopens > 0 && !tooMuch && (
                        <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>
                                The customer will owe {formatZAR(reopens)} on this invoice again. If they shouldn&apos;t,
                                cancel, apply a credit note first, then refund the credit note.
                            </span>
                        </div>
                    )}
                    <div className="space-y-1.5">
                        <Label htmlFor="refund-reference">Reference (optional)</Label>
                        <Input
                            id="refund-reference"
                            maxLength={100}
                            value={reference}
                            onChange={(e) => setReference(e.target.value)}
                            placeholder="Bank reference or slip number"
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="refund-reason">Reason</Label>
                        <Textarea
                            id="refund-reason"
                            rows={2}
                            maxLength={500}
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            placeholder="Customer was charged twice"
                        />
                    </div>
                </div>

                <DialogFooter className="gap-2 sm:gap-0">
                    <Button variant="outline" onClick={onClose} disabled={refund.isPending}>
                        Cancel
                    </Button>
                    <Button
                        onClick={() => refund.mutate()}
                        disabled={!(value > 0) || tooMuch || reason.trim().length < 3 || refund.isPending}
                        className="gap-1.5"
                    >
                        {refund.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                        Record refund
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
