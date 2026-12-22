"use client";

import { cn } from "../../lib/utils";

// Same colours the API assigns to each status (STATUS_COLORS in scheduling.service).
const ITEMS: { label: string; colour: string; muted?: boolean }[] = [
    { label: "Requested", colour: "#9ca3af" },
    { label: "Assigned", colour: "#3b82f6" },
    { label: "En route", colour: "#8b5cf6" },
    { label: "On site", colour: "#f59e0b" },
    { label: "Paused", colour: "#f97316" },
    { label: "Completed", colour: "#10b981" },
    { label: "Cancelled (locked)", colour: "#cbd5e1", muted: true },
];

/** What the block colours and the EMERGENCY tag on the dispatch boards mean. */
export function BoardLegend({ className }: { className?: string }) {
    return (
        <ul
            aria-label="Colour key"
            className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}
        >
            {ITEMS.map((item) => (
                <li key={item.label} className="inline-flex items-center gap-1.5">
                    <span
                        className={cn("h-2.5 w-2.5 rounded-sm", item.muted && "opacity-60")}
                        style={{ backgroundColor: item.colour }}
                        aria-hidden
                    />
                    {item.label}
                </li>
            ))}
            <li className="inline-flex items-center gap-1.5">
                <span className="rounded bg-rose-600 px-1 text-[9px] font-bold uppercase leading-4 text-white">Emergency</span>
                Emergency job
            </li>
        </ul>
    );
}
