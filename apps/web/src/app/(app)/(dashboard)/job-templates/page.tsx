"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../../../lib/api";
import {
  FilePlus,
  Plus,
  Trash2,
  Loader2,
  ListChecks,
  Pencil,
} from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Label } from "../../../../components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../../components/ui/dialog";
import { StarterPackPicker } from "../../../../components/settings/starter-pack-picker";
import { useToast } from "../../../../hooks/use-toast";
import { useAuthStore } from "../../../../store/auth";

type LineItem = { name: string; quantity: number; unitPrice: number };
type ChecklistItem = { label: string; required: boolean };

interface JobTemplate {
  id: string;
  name: string;
  defaultDurationMin: number | null;
  defaultPriority: string;
  requiredSkills: string[];
  defaultLineItems: LineItem[] | null;
  defaultChecklist: Array<{ label: string; required?: boolean }> | null;
}

interface Draft {
  id: string | null;
  name: string;
  duration: string;
  skills: string;
  items: LineItem[];
  checklist: ChecklistItem[];
}

const emptyDraft = (): Draft => ({
  id: null,
  name: "",
  duration: "60",
  skills: "",
  items: [],
  checklist: [],
});

const draftFrom = (t: JobTemplate): Draft => ({
  id: t.id,
  name: t.name,
  duration: t.defaultDurationMin ? String(t.defaultDurationMin) : "",
  skills: (t.requiredSkills ?? []).join(", "),
  items: (t.defaultLineItems ?? []).map((i) => ({
    name: i.name,
    quantity: Number(i.quantity),
    unitPrice: Number(i.unitPrice),
  })),
  checklist: (t.defaultChecklist ?? []).map((c) => ({
    label: c.label,
    required: c.required !== false,
  })),
});

export default function JobTemplatesPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const isAdmin = useAuthStore((s) => s.user?.role === "ADMIN");
  const {
    data: templates = [],
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["job-templates"],
    queryFn: () =>
      api
        .get("/job-templates")
        .then((r) => r.data.data.templates as JobTemplate[]),
  });

  const [draft, setDraft] = useState<Draft | null>(null);
  const set = (patch: Partial<Draft>) =>
    setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        name: d.name.trim(),
        defaultDurationMin: d.duration ? Number(d.duration) : undefined,
        requiredSkills: d.skills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        defaultLineItems: d.items.filter((i) => i.name.trim()),
        defaultChecklist: d.checklist
          .map((c) => ({ label: c.label.trim(), required: c.required }))
          .filter((c) => c.label),
      };
      return d.id
        ? api.patch(`/job-templates/${d.id}`, body)
        : api.post("/job-templates", body);
    },
    onSuccess: () => {
      setDraft(null);
      qc.invalidateQueries({ queryKey: ["job-templates"] });
      toast({ title: "Job type saved" });
    },
    onError: (e: any) =>
      toast({
        title: "Could not save the job type",
        description: e?.response?.data?.message ?? "",
        variant: "destructive",
      }),
  });

  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/job-templates/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["job-templates"] }),
    onError: (e: any) =>
      toast({
        title: "Could not remove the job type",
        description: e?.response?.data?.message ?? "",
        variant: "destructive",
      }),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="page-title flex items-center gap-2">
            <FilePlus className="h-6 w-6" /> Job types
          </h1>
          <p className="page-subtitle">
            Reusable job types with default line items and a checklist. Required
            checklist items must be ticked before the job can be completed.
          </p>
        </div>
        <Button
          onClick={() => setDraft(emptyDraft())}
          className="gap-2 self-start sm:self-auto"
        >
          <Plus className="h-4 w-4" /> New job type
        </Button>
      </div>

      {isError && (
        <div role="alert" className="surface-card p-6 text-sm text-rose-700">
          Job types couldn&apos;t load. Refresh to try again.
        </div>
      )}

      {isAdmin && !isLoading && !isError && (
        <details className="surface-card p-4" open={templates.length === 0}>
          <summary className="cursor-pointer text-sm font-medium">
            Add a ready-made pack for your trade
          </summary>
          <div className="mt-4">
            <StarterPackPicker />
          </div>
        </details>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {isLoading &&
          [0, 1, 2].map((i) => (
            <div key={i} className="surface-card h-28 animate-pulse" />
          ))}
        {templates.map((t) => {
          const checklist = t.defaultChecklist ?? [];
          const required = checklist.filter((c) => c.required).length;
          return (
            <div key={t.id} className="surface-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold">{t.name}</div>
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    onClick={() => setDraft(draftFrom(t))}
                    aria-label={`Edit ${t.name}`}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Remove the job type "${t.name}"? Existing jobs keep it.`,
                        )
                      )
                        del.mutate(t.id);
                    }}
                    aria-label={`Remove ${t.name}`}
                    className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {t.defaultDurationMin ?? "—"} min · {t.defaultPriority}
              </div>
              {t.requiredSkills?.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {t.requiredSkills.map((s) => (
                    <span
                      key={s}
                      className="text-[10px] bg-slate-100 px-1.5 py-0.5 rounded"
                    >
                      {s}
                    </span>
                  ))}
                </div>
              )}
              <div className="text-xs text-slate-500 mt-2 flex items-center gap-1.5">
                <span>{t.defaultLineItems?.length ?? 0} line items</span>
                <span aria-hidden>·</span>
                <ListChecks className="h-3.5 w-3.5" aria-hidden />
                <span>
                  {checklist.length} checklist items
                  {required > 0 ? ` (${required} required)` : ""}
                </span>
              </div>
            </div>
          );
        })}
        {!isLoading && !isError && templates.length === 0 && (
          <div className="surface-card p-6 text-center text-sm text-slate-500 md:col-span-3">
            No job types yet. Create one (for example &quot;Geyser
            replacement&quot;) so jobs carry the right checklist and forms.
          </div>
        )}
      </div>

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Edit job type" : "New job type"}
            </DialogTitle>
            <DialogDescription>
              Changes apply to new jobs. Jobs that already exist keep their
              checklist.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="jt-name">Name</Label>
                <Input
                  id="jt-name"
                  value={draft.name}
                  onChange={(e) => set({ name: e.target.value })}
                  placeholder="e.g. Geyser replacement"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="jt-duration">Duration (minutes)</Label>
                  <Input
                    id="jt-duration"
                    type="number"
                    min={1}
                    value={draft.duration}
                    onChange={(e) => set({ duration: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="jt-skills">Skills (comma separated)</Label>
                  <Input
                    id="jt-skills"
                    value={draft.skills}
                    onChange={(e) => set({ skills: e.target.value })}
                    placeholder="plumbing, gas"
                  />
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Checklist</legend>
                {draft.checklist.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No checklist items. Add the steps a technician must do on
                    this kind of job.
                  </p>
                )}
                {draft.checklist.map((c, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <Input
                      aria-label={`Checklist item ${i + 1}`}
                      value={c.label}
                      onChange={(e) =>
                        set({
                          checklist: draft.checklist.map((x, j) =>
                            j === i ? { ...x, label: e.target.value } : x,
                          ),
                        })
                      }
                      placeholder="e.g. Isolate water and power"
                    />
                    <label className="flex shrink-0 items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={c.required}
                        onChange={(e) =>
                          set({
                            checklist: draft.checklist.map((x, j) =>
                              j === i
                                ? { ...x, required: e.target.checked }
                                : x,
                            ),
                          })
                        }
                        className="h-4 w-4"
                      />
                      Required
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        set({
                          checklist: draft.checklist.filter((_, j) => j !== i),
                        })
                      }
                      aria-label={`Remove checklist item ${i + 1}`}
                      className="rounded p-1.5 text-slate-500 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    set({
                      checklist: [
                        ...draft.checklist,
                        { label: "", required: false },
                      ],
                    })
                  }
                >
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add checklist item
                </Button>
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">
                  Default line items
                </legend>
                {draft.items.map((it, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-[1fr_4.5rem_6rem_auto] items-center gap-1.5"
                  >
                    <Input
                      aria-label={`Line ${i + 1} name`}
                      value={it.name}
                      onChange={(e) =>
                        set({
                          items: draft.items.map((x, j) =>
                            j === i ? { ...x, name: e.target.value } : x,
                          ),
                        })
                      }
                      placeholder="Name"
                    />
                    <Input
                      aria-label={`Line ${i + 1} quantity`}
                      type="number"
                      value={it.quantity}
                      onChange={(e) =>
                        set({
                          items: draft.items.map((x, j) =>
                            j === i
                              ? { ...x, quantity: Number(e.target.value) }
                              : x,
                          ),
                        })
                      }
                    />
                    <Input
                      aria-label={`Line ${i + 1} unit price`}
                      type="number"
                      value={it.unitPrice}
                      onChange={(e) =>
                        set({
                          items: draft.items.map((x, j) =>
                            j === i
                              ? { ...x, unitPrice: Number(e.target.value) }
                              : x,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        set({ items: draft.items.filter((_, j) => j !== i) })
                      }
                      aria-label={`Remove line ${i + 1}`}
                      className="rounded p-1.5 text-slate-500 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    set({
                      items: [
                        ...draft.items,
                        { name: "", quantity: 1, unitPrice: 0 },
                      ],
                    })
                  }
                >
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add line item
                </Button>
              </fieldset>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setDraft(null)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => save.mutate(draft)}
                  disabled={!draft.name.trim() || save.isPending}
                >
                  {save.isPending && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  Save
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
