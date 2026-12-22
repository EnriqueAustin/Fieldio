"use client";

import { useState } from "react";
import { Banknote } from "lucide-react";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { useFieldPayment, type FieldPaymentMethod } from "./use-field-payment";

const METHODS: { value: FieldPaymentMethod; label: string }[] = [
    { value: "CASH", label: "Cash" },
    { value: "EFT", label: "EFT" },
    { value: "CARD_MACHINE", label: "Card machine" },
];

/** "Customer paid on site": the tech records how they were paid. No invoice amounts are shown;
 *  paying in full is a toggle and the server settles the balance. */
export function FieldPaymentStep({ jobId, enabled }: { jobId: string; enabled: boolean }) {
    const { recordPayment, isRecording } = useFieldPayment();
    const [open, setOpen] = useState(false);
    const [method, setMethod] = useState<FieldPaymentMethod>("CASH");
    const [full, setFull] = useState(true);
    const [amount, setAmount] = useState("");
    const [reference, setReference] = useState("");

    if (!open) {
        return (
            <Button variant="outline" className="h-11 w-full sm:w-auto" onClick={() => setOpen(true)} disabled={!enabled}>
                <Banknote className="mr-2 h-4 w-4" />
                Customer paid on site
            </Button>
        );
    }

    const parsedAmount = Number(amount.replace(",", "."));
    const amountValid = full || (Number.isFinite(parsedAmount) && parsedAmount > 0);

    const submit = () => {
        recordPayment({
            jobId,
            method,
            ...(full ? {} : { amount: parsedAmount }),
            ...(reference.trim() ? { reference: reference.trim() } : {}),
        });
        setOpen(false);
        setFull(true);
        setAmount("");
        setReference("");
    };

    return (
        <div className="space-y-3 rounded-xl border p-3">
            <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">How did they pay?</legend>
                <div className="grid grid-cols-3 gap-2">
                    {METHODS.map((m) => (
                        <button
                            key={m.value}
                            type="button"
                            aria-pressed={method === m.value}
                            onClick={() => setMethod(m.value)}
                            className={`min-h-[48px] rounded-xl border text-sm font-semibold transition active:scale-[0.98] ${
                                method === m.value ? "border-primary bg-primary text-primary-foreground" : "border-slate-300 bg-background"
                            }`}
                        >
                            {m.label}
                        </button>
                    ))}
                </div>
            </fieldset>

            <label className="flex min-h-[44px] items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5" checked={full} onChange={(e) => setFull(e.target.checked)} />
                Customer paid the full amount
            </label>
            {!full && (
                <div className="space-y-1.5">
                    <label htmlFor="field-pay-amount" className="text-sm font-medium">
                        Amount received (R)
                    </label>
                    <Input
                        id="field-pay-amount"
                        className="h-11"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                    />
                </div>
            )}

            <div className="space-y-1.5">
                <label htmlFor="field-pay-ref" className="text-sm font-medium">
                    Reference (optional)
                </label>
                <Input
                    id="field-pay-ref"
                    className="h-11"
                    maxLength={100}
                    placeholder={method === "EFT" ? "Proof of payment ref" : "Slip or receipt no."}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                />
            </div>

            <div className="flex gap-2">
                <Button variant="ghost" className="h-12" onClick={() => setOpen(false)}>
                    Cancel
                </Button>
                <Button className="h-12 flex-1" onClick={submit} disabled={!amountValid || isRecording}>
                    {isRecording ? "Saving…" : "Record payment"}
                </Button>
            </div>
        </div>
    );
}
