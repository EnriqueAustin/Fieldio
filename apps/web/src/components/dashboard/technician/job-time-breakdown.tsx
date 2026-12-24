"use client";

import { useEffect, useState } from "react";
import { clockRanOut } from "../../../lib/offline-mutations";
import type { JobTimeSplit } from "./types";

const formatDuration = (totalSeconds: number) => {
    const minutes = Math.floor(totalSeconds / 60);
    if (minutes < 1) return "0 min";
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
};

/** On-site and travel time shown apart: the drive isn't time on the job. */
export function JobTimeBreakdown({ split }: { split: JobTimeSplit }) {
    const [now, setNow] = useState(() => Date.now());
    const running = split.running && !clockRanOut(split.running.since) ? split.running : null;
    useEffect(() => {
        if (!running) return;
        const id = setInterval(() => setNow(Date.now()), 15_000);
        return () => clearInterval(id);
    }, [running]);

    const live = running ? Math.max(0, Math.floor((now - new Date(running.since).getTime()) / 1000)) : 0;
    const travel = split.travelSeconds + (running?.type === "TRAVEL" ? live : 0);
    const onSite = split.onSiteSeconds + (running?.type === "WRENCH" ? live : 0);

    return (
        <div className="min-w-0">
            <div className="text-xl font-semibold tabular-nums text-slate-900">{formatDuration(onSite)}</div>
            <div className="text-xs text-muted-foreground">
                On site{running?.type === "WRENCH" ? " · clock running" : ""} · Travel {formatDuration(travel)}
                {running?.type === "TRAVEL" ? " · on the way" : ""}
            </div>
        </div>
    );
}
