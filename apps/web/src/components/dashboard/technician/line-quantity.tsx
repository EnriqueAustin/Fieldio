"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { NumberInput } from "../../ui/number-input";
import type { JobLineItem } from "./types";

const STEP_BUTTON = "flex h-11 w-11 items-center justify-center active:scale-95 disabled:opacity-30";
const rounded = (n: number) => Math.round(n * 1000) / 1000;

/** Quantity of a line: type it ("45", "2,5") or step it by one. */
export function LineQuantity({ item, onChange }: { item: JobLineItem; onChange: (quantity: number) => void }) {
    const [typed, setTyped] = useState<string | null>(null);
    const latest = useRef({ typed, onChange });
    latest.current = { typed, onChange };

    // What this control last asked for. The list catches up a moment later, and quick taps must not count from its old value.
    const [asked, setAsked] = useState<number | null>(null);
    useEffect(() => {
        if (asked === item.quantity) setAsked(null);
    }, [asked, item.quantity]);
    const quantity = asked ?? item.quantity;

    const change = (next: number) => {
        setTyped(null);
        latest.current.typed = null;
        if (!(next > 0) || next === quantity) return;
        setAsked(next);
        onChange(next);
    };

    // The row is swapped for the server's copy once its add lands; keep what was being typed.
    useEffect(
        () => () => {
            const { typed: unsaved, onChange: save } = latest.current;
            if (Number(unsaved) > 0) save(rounded(Number(unsaved)));
        },
        []
    );

    return (
        <div className="flex items-center rounded-lg border" role="group" aria-label={`Quantity of ${item.name}`}>
            <button
                type="button"
                onClick={() => change(rounded(quantity - 1))}
                disabled={quantity <= 1}
                aria-label={`One less ${item.name}`}
                className={`${STEP_BUTTON} rounded-l-lg`}
            >
                <Minus className="h-4 w-4" />
            </button>
            <NumberInput
                aria-label={`Type the quantity of ${item.name}`}
                value={typed ?? quantity}
                onChange={(e) => setTyped(e.target.value)}
                onFocus={(e) => e.target.select()}
                onBlur={() => typed !== null && change(rounded(Number(typed)))}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                className="h-11 w-16 border-x bg-transparent px-1 text-center text-base font-semibold tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
            <button
                type="button"
                onClick={() => change(rounded(quantity + 1))}
                aria-label={`One more ${item.name}`}
                className={`${STEP_BUTTON} rounded-r-lg`}
            >
                <Plus className="h-4 w-4" />
            </button>
        </div>
    );
}
