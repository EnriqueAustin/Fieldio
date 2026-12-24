"use client";

import { Input } from "@/components/ui/input";
import type { DiscountType } from "@/lib/discount";
import { cn } from "@/lib/utils";

const TYPES: { type: DiscountType; text: string; name: string }[] = [
    { type: "PERCENT", text: "%", name: "Percentage" },
    { type: "AMOUNT", text: "R", name: "Rand amount" },
];

interface Props {
    id: string;
    /** Names the switch for screen readers, e.g. "Discount type". */
    typeLabel: string;
    type: DiscountType;
    value: string;
    onChange: (next: { type: DiscountType; value: string }) => void;
    errorId?: string;
}

export function PercentOrRandInput({ id, typeLabel, type, value, onChange, errorId }: Props) {
    return (
        <div className="flex">
            <div role="group" aria-label={typeLabel} className="flex shrink-0">
                {TYPES.map((t, i) => (
                    <button
                        key={t.type}
                        type="button"
                        aria-label={t.name}
                        aria-pressed={type === t.type}
                        onClick={() => onChange({ type: t.type, value })}
                        className={cn(
                            "h-10 w-10 border border-r-0 border-input text-sm font-medium",
                            i === 0 && "rounded-l-md",
                            type === t.type ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted",
                        )}
                    >
                        {t.text}
                    </button>
                ))}
            </div>
            <Input
                id={id}
                type="number"
                min={0}
                step="0.01"
                className="w-full rounded-l-none sm:w-28"
                placeholder="0"
                value={value}
                aria-invalid={!!errorId}
                aria-describedby={errorId}
                onChange={(e) => onChange({ type, value: e.target.value })}
            />
        </div>
    );
}
