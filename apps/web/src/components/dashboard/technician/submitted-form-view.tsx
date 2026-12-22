"use client";

import { format } from "date-fns";
import { ChevronLeft, FileDown } from "lucide-react";
import { viewCertificatePdf } from "../../forms/certificate-actions";
import { displayAnswer, fieldId, schemaFields, type FormField, type PhotoAnswer } from "../../forms/form-schema";
import type { FormSubmissionLite, FormTemplate } from "./use-forms";

interface SubmittedFormViewProps {
    template: FormTemplate;
    submission: FormSubmissionLite;
    canViewPdf: boolean;
    onClose: () => void;
}

function AnswerRow({ field, value }: { field: FormField; value: unknown }) {
    if (field.type === "table") {
        const columns = field.columns ?? [];
        const rows = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
        return (
            <div className="rounded-xl border p-3">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{field.label}</p>
                {rows.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No rows recorded.</p>
                ) : (
                    <div className="space-y-2">
                        {rows.map((row, r) => (
                            <div key={r} className="rounded-lg bg-slate-50 p-2.5 text-sm">
                                {columns.map((c) => {
                                    const text = displayAnswer(c.type, row?.[c.key]);
                                    return (
                                        <div key={c.key} className="flex justify-between gap-3">
                                            <span className="text-muted-foreground">{c.label}</span>
                                            <span className={text === "Fail" ? "font-semibold text-rose-600" : ""}>{text}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    }

    if (field.type === "photo") {
        const photos = Array.isArray(value) ? (value as PhotoAnswer[]) : [];
        return (
            <div className="rounded-xl border p-3">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{field.label}</p>
                {photos.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No photos.</p>
                ) : (
                    <div className="grid grid-cols-3 gap-2">
                        {photos.map((p, i) => {
                            const src = p.thumbnailUrl || p.url || p.dataUrl;
                            return src ? (
                                <img
                                    key={i}
                                    src={src}
                                    alt={`${field.label} ${i + 1}`}
                                    className="aspect-square w-full rounded-lg border object-cover"
                                />
                            ) : null;
                        })}
                    </div>
                )}
            </div>
        );
    }

    if (field.type === "signature") {
        return (
            <div className="rounded-xl border p-3">
                <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{field.label}</p>
                {typeof value === "string" && value.startsWith("data:image/") ? (
                    <img src={value} alt={field.label} className="h-24 rounded-lg border bg-white p-2" />
                ) : (
                    <p className="text-sm text-muted-foreground">Not signed</p>
                )}
            </div>
        );
    }

    return (
        <div className="rounded-xl border p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{field.label}</p>
            <p
                className={`mt-1 whitespace-pre-line text-sm ${
                    field.type === "passfail" && value === "fail" ? "font-semibold text-rose-600" : ""
                }`}
            >
                {displayAnswer(field.type, value, field.unit)}
            </p>
        </div>
    );
}

/** Read-only view of a form already submitted for this job, shown instead of a blank
 *  form so a second record can't be started by mistake. */
export function SubmittedFormView({ template, submission, canViewPdf, onClose }: SubmittedFormViewProps) {
    const fields = schemaFields(submission.schema ?? template.schema);
    const answers = submission.answers ?? {};
    const by = [submission.user?.firstName, submission.user?.lastName].filter(Boolean).join(" ");

    return (
        <div className="fixed inset-0 z-[60] flex flex-col bg-background">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
                <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex h-11 items-center gap-1 pr-2 text-sm font-medium text-muted-foreground active:scale-95"
                >
                    <ChevronLeft className="h-5 w-5" />
                    Back
                </button>
                <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{template.name}</h2>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
                <p className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                    Submitted {format(new Date(submission.createdAt), "d MMM, HH:mm")}
                    {by ? ` by ${by}` : ""}. This record is locked. Ask the office if something needs correcting.
                </p>

                {canViewPdf && (
                    <button
                        type="button"
                        onClick={() => viewCertificatePdf(submission.id)}
                        className="mb-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 text-sm font-semibold active:scale-[0.99]"
                    >
                        <FileDown className="h-4 w-4" /> View certificate PDF
                    </button>
                )}

                <div className="space-y-3">
                    {fields.map((field, index) =>
                        field.type === "section" ? (
                            <h3 key={fieldId(field, index)} className="border-b border-border pb-1.5 pt-3 text-sm font-semibold">
                                {field.label}
                            </h3>
                        ) : (
                            <AnswerRow key={fieldId(field, index)} field={field} value={answers[fieldId(field, index)]} />
                        )
                    )}
                    {fields.length === 0 && (
                        <p className="text-sm text-muted-foreground">The answers for this record are not available on this phone.</p>
                    )}
                </div>
            </div>
        </div>
    );
}
