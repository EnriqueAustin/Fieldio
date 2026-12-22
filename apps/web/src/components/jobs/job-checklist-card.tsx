"use client";

import { useState } from "react";
import { CheckCircle2, Circle, Loader2, Plus, Trash2 } from "lucide-react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

export interface ChecklistItem {
  id: string;
  label: string;
  isCompleted: boolean;
  required?: boolean;
}

const errorMessage = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { message?: string } } })?.response?.data
    ?.message || fallback;

/**
 * The job's checklist. Anyone who can open the job can tick items; the office
 * (canManage) can also add items, mark them required and remove them.
 * Required items must be ticked before the job can be completed.
 */
export function JobChecklistCard({
  jobId,
  items,
  canManage,
  onChanged,
}: {
  jobId: string;
  items: ChecklistItem[];
  canManage: boolean;
  onChanged: () => void;
}) {
  const [label, setLabel] = useState("");
  const [required, setRequired] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (
    key: string,
    action: () => Promise<unknown>,
    failure: string,
  ) => {
    setBusy(key);
    try {
      await action();
      onChanged();
    } catch (err) {
      toast({ title: errorMessage(err, failure), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const add = () =>
    run(
      "add",
      async () => {
        await api.post(`/jobs/${jobId}/checklist`, {
          label: label.trim(),
          required,
        });
        setLabel("");
        setRequired(false);
      },
      "Could not add the checklist item",
    );

  const requiredOpen = items.filter((i) => i.required && !i.isCompleted).length;

  return (
    <div className="surface-card p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">Checklist</h3>
        {requiredOpen > 0 && (
          <span className="text-xs font-medium text-amber-700">
            {requiredOpen} required item{requiredOpen > 1 ? "s" : ""} to tick
            before completion
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No checklist items.
          {canManage
            ? " Add the steps the technician must do, or set a job type that has a checklist."
            : ""}
        </p>
      ) : (
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy === item.id}
                onClick={() =>
                  run(
                    item.id,
                    () =>
                      api.patch(`/jobs/${jobId}/checklist/${item.id}`, {
                        isCompleted: !item.isCompleted,
                      }),
                    "Could not update the checklist item",
                  )
                }
                aria-pressed={item.isCompleted}
                className={cn(
                  "flex min-h-11 flex-1 items-center gap-3 rounded-lg p-3 text-left transition",
                  item.isCompleted
                    ? "bg-emerald-50/50 hover:bg-emerald-50"
                    : "hover:bg-slate-50",
                )}
              >
                {item.isCompleted ? (
                  <CheckCircle2
                    className="h-5 w-5 shrink-0 text-emerald-500"
                    aria-hidden
                  />
                ) : (
                  <Circle
                    className="h-5 w-5 shrink-0 text-slate-300"
                    aria-hidden
                  />
                )}
                <span
                  className={cn(
                    "text-sm",
                    item.isCompleted && "text-muted-foreground line-through",
                  )}
                >
                  {item.label}
                </span>
                {item.required && (
                  <span className="ml-auto rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                    Required
                  </span>
                )}
              </button>
              {canManage && (
                <>
                  <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={item.required === true}
                      disabled={busy === `req-${item.id}`}
                      onChange={(e) =>
                        run(
                          `req-${item.id}`,
                          () =>
                            api.put(`/jobs/${jobId}/checklist/${item.id}`, {
                              required: e.target.checked,
                            }),
                          "Could not update the checklist item",
                        )
                      }
                    />
                    <span className="sr-only sm:not-sr-only">Required</span>
                  </label>
                  <button
                    type="button"
                    aria-label={`Remove "${item.label}"`}
                    disabled={busy === `del-${item.id}`}
                    onClick={() =>
                      run(
                        `del-${item.id}`,
                        () => api.delete(`/jobs/${jobId}/checklist/${item.id}`),
                        "Could not remove the checklist item",
                      )
                    }
                    className="rounded p-2 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <form
          className="mt-4 flex flex-col gap-2 border-t border-border/60 pt-4 sm:flex-row sm:items-center"
          onSubmit={(e) => {
            e.preventDefault();
            if (label.trim()) void add();
          }}
        >
          <Input
            aria-label="New checklist item"
            placeholder="e.g. Isolate water and power"
            value={label}
            maxLength={200}
            onChange={(e) => setLabel(e.target.value)}
          />
          <label className="flex shrink-0 items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={required}
              onChange={(e) => setRequired(e.target.checked)}
            />
            Required
          </label>
          <Button
            type="submit"
            size="sm"
            disabled={!label.trim() || busy === "add"}
            className="gap-1.5"
          >
            {busy === "add" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            Add item
          </Button>
        </form>
      )}
    </div>
  );
}
