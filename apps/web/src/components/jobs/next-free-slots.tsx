"use client";

import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import api from "../../lib/api";
import { cn } from "../../lib/utils";

interface Slot {
  start: string;
  end: string;
  techs: { id: string; name: string }[];
}

interface Props {
  durationMin: number;
  /** An emergency can start now; other priorities need an hour's notice. */
  priority?: string;
  /** When set, only slots where this tech is free. */
  techId?: string;
  selectedStart?: string | null;
  onPick: (slot: { start: Date; end: Date; techId: string | null }) => void;
}

/** Earliest open times across the team, one click to fill start, end and tech. */
export function NextFreeSlots({
  durationMin,
  priority,
  techId,
  selectedStart,
  onPick,
}: Props) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["free-slots", durationMin, techId ?? null, priority ?? null],
    queryFn: () =>
      api
        .get("/schedule/free-slots", {
          params: { durationMin, ...(techId ? { techId } : {}), ...(priority ? { priority } : {}) },
        })
        .then((r) => r.data.data as { timeZone: string; slots: Slot[] }),
    staleTime: 60_000,
  });

  const tz = data?.timeZone ?? "Africa/Johannesburg";
  const day = new Intl.DateTimeFormat("en-ZA", {
    timeZone: tz,
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const time = new Intl.DateTimeFormat("en-ZA", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const slots = (data?.slots ?? []).filter(
    (s) => !techId || s.techs.some((t) => t.id === techId),
  );

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <CalendarClock className="h-3.5 w-3.5" />
        Next free{" "}
        {durationMin >= 60
          ? `${Math.round((durationMin / 60) * 10) / 10}h`
          : `${durationMin} min`}{" "}
        slots
      </p>
      {isLoading ? (
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-14 animate-pulse rounded-lg bg-slate-100"
            />
          ))}
        </div>
      ) : isError ? (
        <p className="text-xs text-muted-foreground">
          Couldn&apos;t check availability. Pick a time below.
        </p>
      ) : slots.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {techId
            ? "That tech has no free slot this week."
            : "Nobody is free this week."}{" "}
          Pick a time below.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
          {slots.map((s) => {
            const tech = techId
              ? s.techs.find((t) => t.id === techId)
              : s.techs[0];
            const active =
              selectedStart &&
              new Date(selectedStart).getTime() === new Date(s.start).getTime();
            return (
              <button
                key={s.start}
                type="button"
                onClick={() =>
                  onPick({
                    start: new Date(s.start),
                    end: new Date(s.end),
                    techId: tech?.id ?? null,
                  })
                }
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition",
                  active
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-border bg-white hover:border-slate-400",
                )}
              >
                <span
                  className={cn(
                    "block whitespace-nowrap text-xs",
                    active ? "text-slate-300" : "text-muted-foreground",
                  )}
                >
                  {day.format(new Date(s.start))}
                </span>
                <span className="block truncate text-sm">
                  <span className="font-semibold tabular-nums">
                    {time.format(new Date(s.start))}
                  </span>{" "}
                  <span
                    className={
                      active ? "text-slate-300" : "text-muted-foreground"
                    }
                  >
                    {tech?.name}
                    {!techId && s.techs.length > 1
                      ? ` +${s.techs.length - 1}`
                      : ""}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
