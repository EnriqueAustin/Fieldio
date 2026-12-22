"use client";

import { format } from "date-fns";
import { Check } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import type { TechnicianJob } from "./types";

interface ChecklistCardProps {
    job: TechnicianJob;
    onToggle: (checkId: string, isCompleted: boolean) => void;
}

export function ChecklistCard({ job, onToggle }: ChecklistCardProps) {
    const total = job.checklist.length;
    const done = job.checklist.filter((item) => item.isCompleted).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    const requiredOpen = job.checklist.filter((item) => item.required && !item.isCompleted).length;

    return (
        <Card>
            <CardHeader className="space-y-2 pb-3">
                <div className="flex items-center justify-between gap-3">
                    <CardTitle>Service checklist</CardTitle>
                    {total > 0 && (
                        <span
                            className={`text-sm font-semibold tabular-nums ${
                                done === total ? "text-emerald-600" : "text-muted-foreground"
                            }`}
                        >
                            {done} of {total}
                        </span>
                    )}
                </div>
                {requiredOpen > 0 && (
                    <p className="text-xs font-medium text-amber-700">
                        Finish the checklist: {requiredOpen} required {requiredOpen === 1 ? "item" : "items"} still open.
                    </p>
                )}
                {total > 0 && (
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                        <div
                            className={`h-full rounded-full transition-all ${done === total ? "bg-emerald-500" : "bg-blue-600"}`}
                            style={{ width: `${pct}%` }}
                        />
                    </div>
                )}
            </CardHeader>
            <CardContent className="space-y-2">
                {job.description && (
                    <div className="rounded-xl border-l-4 border-l-blue-400 bg-slate-50 p-3 text-sm text-slate-700">
                        <div className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            From the office
                        </div>
                        {job.description}
                    </div>
                )}
                {total === 0 ? (
                    <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
                        No checklist items were created for this job yet.
                    </div>
                ) : (
                    job.checklist.map((item) => (
                        <button
                            key={item.id}
                            type="button"
                            role="checkbox"
                            aria-checked={item.isCompleted}
                            onClick={() => onToggle(item.id, !item.isCompleted)}
                            className={`flex min-h-[56px] w-full items-center gap-3 rounded-xl border p-3 text-left transition active:scale-[0.99] ${
                                item.isCompleted ? "border-emerald-200 bg-emerald-50/60" : "hover:bg-slate-50"
                            }`}
                        >
                            <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 ${
                                    item.isCompleted
                                        ? "border-emerald-500 bg-emerald-500 text-white"
                                        : "border-slate-300 bg-white"
                                }`}
                            >
                                {item.isCompleted && <Check className="h-4 w-4" strokeWidth={3} />}
                            </span>
                            <div className="flex-1">
                                <div
                                    className={`font-medium ${
                                        item.isCompleted ? "text-slate-500 line-through" : "text-slate-900"
                                    }`}
                                >
                                    {item.label}
                                    {item.required && (
                                        <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-amber-800 no-underline">
                                            Required
                                        </span>
                                    )}
                                </div>
                                {item.completedAt && (
                                    <div className="text-xs text-muted-foreground">
                                        Done {format(new Date(item.completedAt), "HH:mm")}
                                    </div>
                                )}
                            </div>
                        </button>
                    ))
                )}
            </CardContent>
        </Card>
    );
}
