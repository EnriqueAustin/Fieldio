"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { draftError, type DiscountDraft, type DiscountType } from "@/lib/discount";
import { cn } from "@/lib/utils";

interface Props {
    idPrefix: string;
    draft: DiscountDraft;
    onChange: (draft: DiscountDraft) => void;
    /** Before the discount, excl. VAT. */
    subtotal: number;
}

const TYPES: { type: DiscountType; text: string; name: string }[] = [
    { type: "PERCENT", text: "%", name: "Percentage" },
    { type: "AMOUNT", text: "R", name: "Rand amount" },
];

export function DiscountFields({ idPrefix, draft, onChange, subtotal }: Props) {
    const error = draftError(draft, subtotal);
    return (
        <div className="space-y-1.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-discount`}>Discount (optional)</Label>
                    <div className="flex">
                        <div role="group" aria-label="Discount type" className="flex shrink-0">
                            {TYPES.map((t, i) => (
                                <button
                                    key={t.type}
                                    type="button"
                                    aria-label={t.name}
                                    aria-pressed={draft.type === t.type}
                                    onClick={() => onChange({ ...draft, type: t.type })}
                                    className={cn(
                                        "h-10 w-10 border border-r-0 border-input text-sm font-medium",
                                        i === 0 && "rounded-l-md",
                                        draft.type === t.type ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted",
                                    )}
                                >
                                    {t.text}
                                </button>
                            ))}
                        </div>
                        <Input
                            id={`${idPrefix}-discount`}
                            type="number"
                            min={0}
                            step="0.01"
                            className="w-full rounded-l-none sm:w-28"
                            placeholder="0"
                            value={draft.value}
                            aria-invalid={!!error}
                            aria-describedby={error ? `${idPrefix}-discount-error` : undefined}
                            onChange={(e) => onChange({ ...draft, value: e.target.value })}
                        />
                    </div>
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
