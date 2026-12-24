"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import {
  ArrowUpRight,
  Check,
  FileSignature,
  Loader2,
  Phone,
  PhoneMissed,
  Timer,
} from "lucide-react";
import api from "../../lib/api";
import { ONLINE_ONLY_MUTATION } from "../../lib/offline-mutations";
import { cn, displayName, formatZAR, formatTime } from "../../lib/utils";
import { useToast } from "../../hooks/use-toast";
import { QuoteViewedNote } from "../estimates/quote-engagement";
import { EmptyState } from "./shared";

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;
const ago = (d: string) => `${formatDistanceToNowStrict(new Date(d))} ago`;
const hhmm = (d: string) => formatTime(d);
const money = (v: number) => formatZAR(v, { decimals: 0 });

type TechState = "on_site" | "en_route" | "next" | "done" | "idle";

const STATE_STYLES: Record<TechState, { dot: string; text: string }> = {
  on_site: { dot: "bg-emerald-500", text: "text-emerald-700" },
  en_route: { dot: "bg-blue-500", text: "text-blue-700" },
  next: { dot: "bg-slate-300", text: "text-muted-foreground" },
  done: { dot: "bg-slate-400", text: "text-muted-foreground" },
  idle: { dot: "bg-amber-400", text: "text-amber-700" },
};

interface TechRow {
  id: string;
  name: string;
  state: TechState;
  detail: string;
  jobId?: string;
  done: number;
  total: number;
}

/** Where each technician is in their day, derived from today's jobs. */
// A tech can be live on a job booked for another day, so live jobs are passed in separately.
export function buildTechRows(
  techs: any[],
  todaysJobs: any[],
  liveJobs: any[] = [],
): TechRow[] {
  const byTech = new Map<string, any[]>();
  for (const j of todaysJobs) {
    const id = j.techId ?? j.tech?.id;
    if (!id) continue;
    byTech.set(id, [...(byTech.get(id) ?? []), j]);
  }
  const people = new Map<string, any>();
  for (const t of techs) people.set(t.id, t);
  for (const j of [...todaysJobs, ...liveJobs])
    if (j.tech?.id && !people.has(j.tech.id)) people.set(j.tech.id, j.tech);

  const rows = [...people.values()].map((t): TechRow => {
    const jobs = (byTech.get(t.id) ?? [])
      .slice()
      .sort((a, b) =>
        String(a.scheduledStart).localeCompare(String(b.scheduledStart)),
      );
    const done = jobs.filter((j) => j.status === "COMPLETED").length;
    const base = { id: t.id, name: displayName(t), done, total: jobs.length };
    const mine = [
      ...jobs,
      ...liveJobs.filter((j) => (j.techId ?? j.tech?.id) === t.id),
    ];
    const live =
      mine.find((j) => j.status === "ON_SITE") ??
      mine.find((j) => j.status === "EN_ROUTE");
    if (live) {
      return {
        ...base,
        state: live.status === "ON_SITE" ? "on_site" : "en_route",
        detail: live.title,
        jobId: live.id,
      };
    }
    const next = jobs.find(
      (j) => j.status !== "COMPLETED" && j.status !== "CANCELED",
    );
    if (next)
      return {
        ...base,
        state: "next",
        detail: `Next ${next.scheduledStart ? hhmm(next.scheduledStart) : "job"} · ${next.title}`,
        jobId: next.id,
      };
    if (jobs.length)
      return { ...base, state: "done", detail: "Done for the day" };
    return { ...base, state: "idle", detail: "No jobs today" };
  });
  const order: TechState[] = ["on_site", "en_route", "next", "idle", "done"];
  return rows.sort(
    (a, b) =>
      order.indexOf(a.state) - order.indexOf(b.state) ||
      a.name.localeCompare(b.name),
  );
}

const STATE_LABEL: Record<TechState, string> = {
  on_site: "On site",
  en_route: "En route",
  next: "Waiting",
  done: "Done",
  idle: "Free",
};

export function TechStatusStrip({
  techs,
  todaysJobs,
  liveJobs,
}: {
  techs: any[];
  todaysJobs: any[];
  liveJobs: any[];
}) {
  const rows = buildTechRows(techs, todaysJobs, liveJobs);
  if (rows.length === 0) return null;
  return (
    <div className="surface-card overflow-hidden">
      <div className="flex items-center justify-between border-b border-border/60 px-6 py-3">
        <h3 className="text-sm font-semibold">Technicians today</h3>
        <Link
          href="/schedule"
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
        >
          Dispatch <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
      <div className="flex gap-3 overflow-x-auto px-6 py-4">
        {rows.map((r) => {
          const style = STATE_STYLES[r.state];
          const body = (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{r.name}</span>
                {r.total > 0 && (
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {r.done}/{r.total}
                  </span>
                )}
              </div>
              <div
                className={cn(
                  "mt-1 flex items-center gap-1.5 text-xs font-medium",
                  style.text,
                )}
              >
                <span
                  className={cn("h-2 w-2 shrink-0 rounded-full", style.dot)}
                  aria-hidden
                />
                {STATE_LABEL[r.state]}
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {r.detail}
              </p>
            </>
          );
          const cls =
            "block w-56 shrink-0 rounded-lg border border-border/70 bg-white px-3 py-2.5";
          return r.jobId ? (
            <Link
              key={r.id}
              href={`/jobs/${r.jobId}`}
              className={cn(cls, "transition hover:border-slate-300")}
            >
              {body}
            </Link>
          ) : (
            <div key={r.id} className={cls}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface Callback {
  id: string;
  fromNumber: string;
  status: "MISSED" | "VOICEMAIL";
  startedAt: string;
  attempts: number;
  customer: { id: string; name: string } | null;
}

export function CallbacksCard({ className }: { className?: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useQuery<Callback[]>({
    queryKey: ["dispatch-home-callbacks"],
    queryFn: () =>
      api.get("/calls/callbacks").then((r) => r.data.data.callbacks),
    refetchInterval: 60_000,
  });
  const done = useMutation({
    ...ONLINE_ONLY_MUTATION,
    mutationFn: (id: string) => api.post(`/calls/${id}/callback-done`),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["dispatch-home-callbacks"] }),
    onError: () =>
      toast({ title: "Could not update the call", variant: "destructive" }),
  });
  const rows = data ?? [];

  return (
    <div className={cn("surface-card overflow-hidden", className)}>
      <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
        <div>
          <h3 className="font-semibold">Call-backs</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Missed calls and voicemails, last 14 days
          </p>
        </div>
        <Link
          href="/calls"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700"
        >
          {rows.length > 0 && (
            <span className="rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
              {rows.length}
            </span>
          )}
          Calls <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
      {isLoading ? (
        <div className="h-32 animate-pulse bg-slate-50" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Phone}
          title="No one waiting"
          hint="Missed calls show up here until someone calls back."
        />
      ) : (
        <ul className="max-h-[360px] divide-y divide-border/60 overflow-y-auto">
          {rows.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-6 py-3">
              <PhoneMissed
                className="h-4 w-4 shrink-0 text-rose-500"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {c.customer ? (
                    <Link
                      href={`/customers/${c.customer.id}`}
                      className="hover:underline"
                    >
                      {c.customer.name}
                    </Link>
                  ) : (
                    c.fromNumber
                  )}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {c.customer ? `${c.fromNumber} · ` : ""}
                  {c.status === "VOICEMAIL"
                    ? "Left a voicemail"
                    : "Missed"}{" "}
                  {ago(c.startedAt)}
                  {c.attempts > 1 ? ` · tried ${c.attempts}×` : ""}
                </p>
              </div>
              <a
                href={telHref(c.fromNumber)}
                aria-label={`Call ${c.customer?.name ?? c.fromNumber}`}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-slate-600 transition hover:bg-slate-50"
              >
                <Phone className="h-4 w-4" />
              </a>
              <button
                type="button"
                onClick={() => done.mutate(c.id)}
                aria-label="Mark as called back"
                disabled={done.isPending && done.variables === c.id}
                className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {done.isPending && done.variables === c.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">Called back</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function QuotesWaitingCard({ className }: { className?: string }) {
  const { data, isLoading } = useQuery<any[]>({
    queryKey: ["dispatch-home-quotes-waiting"],
    queryFn: () =>
      api
        .get("/finance/estimates", { params: { status: "SENT" } })
        .then((r) => r.data.data.estimates),
    refetchInterval: 120_000,
  });
  // Longest-waiting first: those are the ones to chase.
  const quotes = (data ?? [])
    .slice()
    .sort((a, b) =>
      String(a.sentAt ?? a.createdAt).localeCompare(
        String(b.sentAt ?? b.createdAt),
      ),
    );
  const value = quotes.reduce((s, q) => s + Number(q.total || 0), 0);

  return (
    <div className={cn("surface-card overflow-hidden", className)}>
      <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
        <div>
          <h3 className="font-semibold">Quotes waiting on a reply</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {quotes.length
              ? `${quotes.length} out · ${money(value)}, longest waiting first`
              : "Sent quotes the customer hasn't answered"}
          </p>
        </div>
        <Link
          href="/estimates?status=SENT"
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
        >
          Quotes <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
      {isLoading ? (
        <div className="h-32 animate-pulse bg-slate-50" />
      ) : quotes.length === 0 ? (
        <EmptyState
          icon={FileSignature}
          title="Nothing outstanding"
          hint="Sent quotes appear here until the customer answers."
        />
      ) : (
        <ul className="max-h-[360px] divide-y divide-border/60 overflow-y-auto">
          {quotes.slice(0, 8).map((q) => (
            <li key={q.id}>
              <Link
                href={`/estimates/${q.id}`}
                className="flex items-center gap-3 px-6 py-3 transition hover:bg-slate-50/70"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {q.customer?.name ?? "Customer"}
                  </p>
                  <QuoteViewedNote quote={q} className="text-xs" />
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums">
                  {money(Number(q.total))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {quotes.length > 8 && (
        <div className="border-t border-border/60 px-6 py-3 text-xs text-muted-foreground">
          Showing 8 of {quotes.length}.
        </div>
      )}
    </div>
  );
}

export interface LateJob {
  job: any;
  minutesLate: number;
  reason: "not_started" | "overrunning";
}

// ASSIGNED past its start means the tech has not set off; ON_SITE past its end is overrunning.
export function findRunningLate(jobs: any[], now = Date.now()): LateJob[] {
  const seen = new Set<string>();
  const late: LateJob[] = [];
  // Only today counts: older open jobs are overdue backlog, not running late.
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  for (const job of jobs) {
    if (seen.has(job.id)) continue;
    seen.add(job.id);
    const start = job.scheduledStart ? new Date(job.scheduledStart).getTime() : null;
    const end = job.scheduledEnd ? new Date(job.scheduledEnd).getTime() : null;
    if (job.status === "ASSIGNED" && start !== null && start >= dayStart && start < now) {
      late.push({ job, minutesLate: Math.floor((now - start) / 60_000), reason: "not_started" });
    } else if (job.status === "ON_SITE" && end !== null && end >= dayStart && end < now) {
      late.push({ job, minutesLate: Math.floor((now - end) / 60_000), reason: "overrunning" });
    }
  }
  return late.sort((a, b) => b.minutesLate - a.minutesLate);
}

export const formatLate = (minutes: number) =>
  minutes < 60
    ? `${Math.max(minutes, 1)} min`
    : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`;

export function RunningLateCard({
  jobs,
  className,
  loading = false,
  earlierNotDone,
  earlierHref = "/jobs",
}: {
  jobs: any[];
  className?: string;
  loading?: boolean;
  /** Open jobs scheduled before today; undefined until counted. */
  earlierNotDone?: number;
  earlierHref?: string;
}) {
  const late = findRunningLate(jobs);
  const earlier = earlierNotDone ?? 0;
  const counting = loading || earlierNotDone === undefined;
  return (
    <div className={cn("surface-card overflow-hidden", className)}>
      <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
        <div>
          <h3 className="font-semibold">Running late</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Not started past their slot, or overrunning on site
          </p>
        </div>
        {late.length > 0 && (
          <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">
            {late.length}
          </span>
        )}
      </div>
      {late.length === 0 ? (
        counting ? (
          <div className="h-32 animate-pulse bg-slate-50" />
        ) : earlier === 0 ? (
          <EmptyState
            icon={Timer}
            title="Everyone is on time"
            hint="Late and overrunning jobs show up here."
          />
        ) : null
      ) : (
        <ul className="max-h-[360px] divide-y divide-border/60 overflow-y-auto">
          {late.slice(0, 8).map(({ job, minutesLate, reason }) => (
            <li key={job.id}>
              <Link
                href={`/jobs/${job.id}`}
                className="flex items-center gap-3 px-6 py-3 transition hover:bg-slate-50/70"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{job.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {job.tech ? displayName(job.tech) : (job.van?.name ?? "No tech")}
                    {job.customer?.name ? ` · ${job.customer.name}` : ""}
                    {" · "}
                    {reason === "not_started" ? "not on the way yet" : "still on site"}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-rose-700">
                  {formatLate(minutesLate)} late
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {late.length > 8 && (
        <div className="border-t border-border/60 px-6 py-3 text-xs text-muted-foreground">
          Showing 8 of {late.length}.
        </div>
      )}
      {earlier > 0 && (
        <Link
          href={earlierHref}
          className="flex items-center justify-between gap-3 border-t border-border/60 bg-amber-50/60 px-6 py-3 text-sm transition hover:bg-amber-50"
        >
          <span>
            <span className="font-semibold tabular-nums">{earlier}</span>{" "}
            {earlier === 1 ? "job" : "jobs"} not done from earlier days
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600">
            View <ArrowUpRight className="h-3 w-3" />
          </span>
        </Link>
      )}
    </div>
  );
}
