"use client";

import { Label } from "@/components/ui/label";
import { depositDraftError, type DepositDraft } from "@/lib/deposit";
import { PercentOrRandInput } from "./percent-or-rand-input";

interface Props {
    idPrefix: string;
    draft: DepositDraft;
    onChange: (draft: DepositDraft) => void;
    /** What the customer signs for: after the discount, incl. VAT. */
    total: number;
}

export function DepositFields({ idPrefix, draft, onChange, total }: Props) {
    const id = `${idPrefix}-deposit`;
    const error = depositDraftError(draft, total);
    return (
        <div className="space-y-1.5">
            <Label htmlFor={id}>Deposit (optional)</Label>
            <PercentOrRandInput
                id={id}
                typeLabel="Deposit type"
                type={draft.type}
                value={draft.value}
                onChange={onChange}
                errorId={error ? `${id}-error` : undefined}
            />
            {error ? (
                <p id={`${id}-error`} role="alert" className="text-xs text-rose-600">
                    {error}
                </p>
            ) : (
                <p className="text-[11px] text-muted-foreground">
                    Asked for once the customer signs, then taken off the invoice.
                </p>
            )}
        </div>
    );
}
