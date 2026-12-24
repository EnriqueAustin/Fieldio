"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { draftError, type DiscountDraft } from "@/lib/discount";
import { PercentOrRandInput } from "./percent-or-rand-input";

interface Props {
    idPrefix: string;
    draft: DiscountDraft;
    onChange: (draft: DiscountDraft) => void;
    /** Before the discount, excl. VAT. */
    subtotal: number;
}

export function DiscountFields({ idPrefix, draft, onChange, subtotal }: Props) {
    const error = draftError(draft, subtotal);
    return (
        <div className="space-y-1.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-discount`}>Discount (optional)</Label>
                    <PercentOrRandInput
                        id={`${idPrefix}-discount`}
                        typeLabel="Discount type"
                        type={draft.type}
                        value={draft.value}
                        onChange={(next) => onChange({ ...draft, ...next })}
                        errorId={error ? `${idPrefix}-discount-error` : undefined}
                    />
                </div>
                <div className="flex-1 space-y-1.5">
                    <Label htmlFor={`${idPrefix}-discount-label`}>Reason shown to the customer</Label>
                    <Input
                        id={`${idPrefix}-discount-label`}
                        maxLength={60}
                        placeholder="e.g. Loyal customer"
                        value={draft.label}
                        onChange={(e) => onChange({ ...draft, label: e.target.value })}
                    />
                </div>
            </div>
            {error && (
                <p id={`${idPrefix}-discount-error`} role="alert" className="text-xs text-rose-600">
                    {error}
                </p>
            )}
        </div>
    );
}
