"use client";

import { useMemo, useState, type DragEvent } from "react";
import {
  addDays,
  format,
  isSameDay,
  isWithinInterval,
  startOfDay,
} from "date-fns";
import { Plus } from "lucide-react";
import { cn } from "../../lib/utils";
import type { BusinessHours, ClosedDate } from "../../lib/company-settings";
import { closedDateOn, crewLabel, defaultDropStart, hoursForDate } from "../../lib/schedule-utils";
import { dropMinutes } from "./job-drag";
import {
  JOB_DRAG_MIME,
  type BoardEvent,
  type BoardLane,
} from "./dispatch-board";

const WEEK_DRAG_MIME = "application/x-fieldio-week-event";
const HOUR_MS = 60 * 60 * 1000;

export type LeaveBlock = {
  userId: string;
  start: string;
  end: string;
  reason?: string | null;
};

type Move = {
  jobId: string;
  start: Date;
  end: Date;
  techId: string | null;
  vanId: string | null;
};

interface Props {
  weekStart: Date;
  events: BoardEvent[];
  lanes: BoardLane[];
  leave: LeaveBlock[];
  businessHours?: BusinessHours;
  closedDates?: ClosedDate[];
  highlightLaneId?: string | null;
  onEventClick: (eventId: string) => void;
  onMove: (move: Move) => void;
  onDropUnscheduled: (drop: Move & { title: string }) => void;
  onSlotClick: (slot: {
    start: Date;
    laneId: string;
    kind: BoardLane["kind"];
  }) => void;
}

const laneOf = (e: BoardEvent) =>
  e.extendedProps.vanId
    ? e.extendedProps.vanId
    : e.extendedProps.techId
      ? e.extendedProps.techId
      : "unassigned";

const assignment = (lane: BoardLane) => ({
  techId: lane.kind === "tech" ? lane.id : null,
  vanId: lane.kind === "van" ? lane.id : null,
});

const hoursLabel = (ms: number) => {
  const h = Math.round((ms / HOUR_MS) * 2) / 2;
  return `${h}h`;
};

/** Techs down the side, Monday to Sunday across; drag a job to another tech or day. */
export function WeekBoard({
  weekStart,
  events,
  lanes,
  leave,
  businessHours,
  closedDates,
  highlightLaneId,
  onEventClick,
  onMove,
  onDropUnscheduled,
  onSlotClick,
}: Props) {
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart],
  );
  const [over, setOver] = useState<string | null>(null);

  const cells = useMemo(() => {
    const map = new Map<string, BoardEvent[]>();
    for (const e of events) {
      if (e.extendedProps.status === "CANCELED") continue;
      const key = `${laneOf(e)}|${format(new Date(e.start), "yyyy-MM-dd")}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(e);
    }
    map.forEach((list) =>
      list.sort((a, b) => +new Date(a.start) - +new Date(b.start)),
    );
    return map;
  }, [events]);

  const leaveOn = (userId: string, day: Date) =>
    leave.find((l) => {
      const s = startOfDay(new Date(l.start));
      const e = new Date(l.end);
      return (
        l.userId === userId &&
        isWithinInterval(day, { start: s, end: new Date(e.getTime() - 1) })
      );
    });

  const drop = (e: DragEvent, lane: BoardLane, day: Date) => {
    e.preventDefault();
    setOver(null);
    const internal = e.dataTransfer.getData(WEEK_DRAG_MIME);
    if (internal) {
      const ev = events.find((x) => x.id === internal);
      if (!ev) return;
      const oldStart = new Date(ev.start);
      const duration = Math.max(
        new Date(ev.end).getTime() - oldStart.getTime(),
        15 * 60_000,
      );
      if (laneOf(ev) === lane.id && isSameDay(oldStart, day)) return;
      // Same time of day on the new day, same length.
      const start = new Date(day);
      start.setHours(oldStart.getHours(), oldStart.getMinutes(), 0, 0);
      onMove({
        jobId: ev.id,
        start,
        end: new Date(start.getTime() + duration),
        ...assignment(lane),
      });
      return;
    }
    const raw = e.dataTransfer.getData(JOB_DRAG_MIME);
    if (!raw) return;
    try {
      const { jobId, title, durationMin } = JSON.parse(raw) as {
        jobId: string;
        title: string;
        durationMin?: number;
      };
      const start = defaultDropStart(day, businessHours);
      onDropUnscheduled({
        jobId,
        title,
        start,
        end: new Date(start.getTime() + dropMinutes(durationMin) * 60_000),
        ...assignment(lane),
      });
    } catch {
      /* not a job drag */
    }
  };

  const today = new Date();

  return (
    <div className="h-full overflow-auto rounded-lg border border-border">
      <table className="w-full min-w-[860px] table-fixed border-collapse text-sm">
        <thead className="sticky top-0 z-10 bg-background">
          <tr>
            <th className="sticky left-0 z-20 w-40 border-b border-r border-border bg-background px-3 py-2 text-left text-xs font-medium text-muted-foreground">
              Team
            </th>
            {days.map((d) => {
              const closed = !hoursForDate(businessHours, d, closedDates);
              return (
                <th
                  key={d.toISOString()}
                  className={cn(
                    "border-b border-r border-border px-2 py-2 text-left text-xs font-medium",
                    isSameDay(d, today)
                      ? "text-primary"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="whitespace-nowrap">
                    {format(d, "EEE d")}
                  </span>
                  {closed && (
                    <span
                      className="ml-1 font-normal opacity-70"
                      title={closedDateOn(closedDates, d)?.reason ?? undefined}
                    >
                      closed
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {lanes.map((lane) => (
            <tr
              key={lane.id}
              className={cn(highlightLaneId === lane.id && "bg-primary/5")}
            >
              <th className="sticky left-0 z-[5] border-b border-r border-border bg-background px-3 py-2 text-left align-top font-normal">
                <span
                  className={cn(
                    "block truncate font-medium",
                    lane.kind === "unassigned" && "text-muted-foreground",
                  )}
                >
                  {lane.label}
                </span>
                {lane.kind === "van" && lane.sublabel && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {lane.sublabel}
                  </span>
                )}
              </th>
              {days.map((day) => {
                const key = `${lane.id}|${format(day, "yyyy-MM-dd")}`;
                const list = cells.get(key) ?? [];
                const away =
                  lane.kind === "tech" ? leaveOn(lane.id, day) : undefined;
                const closed = !hoursForDate(businessHours, day, closedDates);
                const booked = list.reduce(
                  (sum, e) =>
                    sum +
                    Math.max(
                      0,
                      new Date(e.end).getTime() - new Date(e.start).getTime(),
                    ),
                  0,
                );
                return (
                  <td
                    key={key}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (over !== key) setOver(key);
                    }}
                    onDragLeave={() => setOver((o) => (o === key ? null : o))}
                    onDrop={(e) => drop(e, lane, day)}
                    className={cn(
                      "group relative h-20 border-b border-r border-border p-1 align-top",
                      closed && "bg-muted/40",
                      away && "bg-rose-50 dark:bg-rose-500/10",
                      over === key &&
                        "bg-primary/10 ring-2 ring-inset ring-primary/40",
                    )}
                  >
                    {away && (
                      <span className="mb-1 block truncate rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-medium text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                        On leave{away.reason ? ` · ${away.reason}` : ""}
                      </span>
                    )}
                    <div className="space-y-1">
                      {list.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          draggable={ev.editable !== false}
                          onDragStart={(e) => {
                            e.dataTransfer.setData(WEEK_DRAG_MIME, ev.id);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onClick={() => onEventClick(ev.id)}
                          title={[ev.title, crewLabel(ev.extendedProps.crew, "full")].filter(Boolean).join("\n")}
                          className="block w-full cursor-grab rounded border-l-[3px] bg-card px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm ring-1 ring-border transition hover:ring-slate-400 active:cursor-grabbing"
                          style={{ borderLeftColor: ev.backgroundColor }}
                        >
                          <span className="flex items-center gap-1 font-semibold tabular-nums">
                            {format(new Date(ev.start), "HH:mm")}
                            {ev.extendedProps.priority === "EMERGENCY" ? (
                              <span className="shrink-0 rounded bg-rose-600 px-1 text-[9px] font-bold uppercase leading-4 text-white">Emergency</span>
                            ) : null}
                          </span>
                          <span className="block truncate">{ev.title}</span>
                          {ev.extendedProps.crew?.length ? (
                            <span className="block truncate text-muted-foreground">
                              {crewLabel(ev.extendedProps.crew)}
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                    {booked > 0 && (
                      <span className="pointer-events-none absolute bottom-1 right-1.5 text-[10px] tabular-nums text-muted-foreground">
                        {hoursLabel(booked)}
                      </span>
                    )}
                    {!closed && !away && (
                      <button
                        type="button"
                        aria-label={`New job for ${lane.label} on ${format(day, "EEE d MMM")}`}
                        onClick={() =>
                          onSlotClick({
                            start: defaultDropStart(day, businessHours),
                            laneId: lane.id,
                            kind: lane.kind,
                          })
                        }
                        className="absolute bottom-1 left-1 hidden rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground group-hover:block"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
