"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { CheckCircle2, ChevronRight, ClipboardCheck, CloudOff, FileDown, FileText, Lock, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { toast } from "../../ui/use-toast";
import { useAuthStore } from "../../../store/auth";
import { viewCertificatePdf } from "../../forms/certificate-actions";
import { formDrafts } from "../../../lib/form-drafts";
import { sweepFormDrafts } from "../../../lib/offline-mutations";
import { keptToast, useOnKept } from "./field-send";
import { FormFillSheet } from "./form-fill-sheet";
import { SubmittedFormView } from "./submitted-form-view";
import { getFields, getSchema, isRequiredForThisJob, useJobForms, type FormTemplate } from "./use-forms";

interface FormsCardProps {
    jobId: string;
}

let swept = false;

/** Work-tab card: on-site forms & CoC for this job. Required-before-completion
 *  forms sort first with a clear status; tap opens the mobile fill sheet. Renders
 *  nothing when the company has no active templates (no noise on form-less jobs). */
export function FormsCard({ jobId }: FormsCardProps) {
    const forms = useJobForms(jobId);
    const userId = useAuthStore((s) => s.user?.id);
    const [active, setActive] = useState<FormTemplate | null>(null);
    const [viewingId, setViewingId] = useState<string | null>(null);
    const [explainLockedId, setExplainLockedId] = useState<string | null>(null);

    const queryClient = useQueryClient();
    useEffect(() => {
        if (swept) return;
        swept = true;
        void sweepFormDrafts(queryClient).catch(() => undefined);
    }, [queryClient]);

    // Kept on the phone (no signal, or a read-only account): close the sheet, so a
    // second tap can't queue a second CoC. The queued submission now owns the photos.
    const submitting = useRef<Parameters<typeof forms.submit>[0] | null>(null);
    useOnKept(forms.submitMutation, () => {
        const sent = submitting.current;
        if (sent) {
            sent.detached = true;
            void formDrafts.clear({ userId: userId ?? "", jobId, templateId: sent.templateId }).catch(() => undefined);
        }
        setActive(null);
        keptToast("Form");
    });

    // Slim while loading; render nothing at all if there are no forms to show.
    if (forms.query.isLoading || !forms.hasForms) return null;

    const canSubmitTemplate = (t: FormTemplate) =>
        getSchema(t).requiresCoc ? forms.canIssueCoC : true;

    const viewingTemplate = viewingId ? forms.templates.find((t) => t.id === viewingId) ?? null : null;
    const viewingSubmission = viewingTemplate ? forms.submissionByTemplate.get(viewingTemplate.id) ?? null : null;

    // A submitted form reopens read-only; a locked CoC explains who can issue it.
    const openTemplate = (t: FormTemplate) => {
        if (forms.submissionByTemplate.has(t.id)) {
            setViewingId(t.id);
        } else if (getSchema(t).requiresCoc && !forms.canIssueCoC) {
            setExplainLockedId((cur) => (cur === t.id ? null : t.id));
        } else {
            setActive(t);
        }
    };

    const handleSubmit = async (payload: { data: Record<string, unknown>; signatureUrl?: string }): Promise<boolean> => {
        if (!active) return false;
        const { id, name } = active;
        const submission: Parameters<typeof forms.submit>[0] = {
            jobId,
            templateId: id,
            correcting: forms.voidedByTemplate.has(id),
            ...payload,
        };
        submitting.current = submission;
        try {
            await forms.submit(submission);
            toast({ title: "Form submitted", description: name });
            if (!submission.detached) setActive(null);
            return true;
        } catch {
            // onError toast is raised by the hook; keep the sheet open to retry.
            return false;
        }
    };

    return (
        <>
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <ClipboardCheck className="h-5 w-5 text-primary" />
                        Forms &amp; compliance
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                    {forms.templates.map((t) => {
                        const schema = getSchema(t);
                        const submission = forms.submissionByTemplate.get(t.id);
                        const submitted = !!submission;
                        const voided = submitted ? undefined : forms.voidedByTemplate.get(t.id);
                        // A queued (offline) submission exists but hasn't synced — block
                        // re-submit so a second tap can't create a duplicate CoC.
                        const queued = Boolean(submission?.pending);
                        const requiredForCompletion = isRequiredForThisJob(t);
                        const isCoc = Boolean(schema.requiresCoc);
                        const locked = isCoc && !forms.canIssueCoC;
                        const gatingPending = requiredForCompletion && !submitted;
                        const questionCount = getFields(t).filter((f) => f.type !== "section").length;
                        // The submitting tech can open their own certificate once it has synced.
                        const canViewPdf = !!submission && !queued && !!userId && submission.userId === userId;

                        return (
                            <div key={t.id} className="space-y-1.5">
                                <button
                                    type="button"
                                    disabled={queued}
                                    onClick={queued ? undefined : () => openTemplate(t)}
                                    className={`flex min-h-[56px] w-full items-center gap-3 rounded-xl border p-3.5 text-left transition active:scale-[0.99] disabled:cursor-default disabled:opacity-90 ${
                                        gatingPending || voided ? "border-amber-300 bg-amber-50" : "hover:bg-slate-50"
                                    }`}
                                >
                                    <span className="shrink-0">
                                        {queued ? (
                                            <CloudOff className="h-5 w-5 text-blue-500" />
                                        ) : submitted ? (
                                            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                                        ) : locked ? (
                                            <Lock className="h-5 w-5 text-amber-500" />
                                        ) : (
                                            <FileText className="h-5 w-5 text-slate-400" />
                                        )}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-medium">{t.name}</span>
                                            {isCoc && (
                                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                                                    <ShieldCheck className="h-3 w-3" /> CoC
                                                </span>
                                            )}
                                            {requiredForCompletion && !submitted && (
                                                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                                                    Required
                                                </span>
                                            )}
                                        </div>
                                        <div className="mt-0.5 text-xs text-muted-foreground">
                                            {queued
                                                ? "Saved — will send when online"
                                                : submitted && submission
                                                ? `Submitted ${format(new Date(submission.createdAt), "d MMM yyyy, HH:mm")}`
                                                : voided
                                                ? `The office voided the last one: ${voided.reason ?? "ask them why"}. Fill it in again.`
                                                : locked
                                                ? "Restricted — tap to see who can issue it"
                                                : requiredForCompletion
                                                ? "Required before completion · Not started"
                                                : `${questionCount} field${questionCount !== 1 ? "s" : ""} · Not started`}
                                        </div>
                                    </div>
                                    <ChevronRight className="h-5 w-5 shrink-0 text-slate-300" />
                                </button>
                                {locked && !submitted && explainLockedId === t.id && (
                                    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                                        This is a Certificate of Compliance, so only someone registered to issue them can submit it.
                                        {forms.cocIssuers.length > 0
                                            ? ` On your team that is ${forms.cocIssuers.join(", ")}.`
                                            : " Nobody on your team has been given the permission yet."}{" "}
                                        Ask the office to give you the “Issue CoC” permission, or have a registered colleague
                                        issue it.
                                    </p>
                                )}
                                {canViewPdf && submission && (
                                    <button
                                        type="button"
                                        onClick={() => viewCertificatePdf(submission.id)}
                                        className="ml-1 inline-flex min-h-[44px] items-center gap-1.5 px-2 text-sm font-medium text-blue-600"
                                    >
                                        <FileDown className="h-4 w-4" /> View certificate PDF
                                    </button>
                                )}
                            </div>
                        );
                    })}

                    {forms.requiredPending && (
                        <p className="pt-1 text-xs font-medium text-amber-700">
                            A required form must be submitted before this job can be completed.
                        </p>
                    )}
                </CardContent>
            </Card>

            {viewingTemplate && viewingSubmission && !viewingSubmission.pending && (
                <SubmittedFormView
                    template={viewingTemplate}
                    submission={viewingSubmission}
                    canViewPdf={!!userId && viewingSubmission.userId === userId}
                    onClose={() => setViewingId(null)}
                />
            )}

            {active && (
                <FormFillSheet
                    userId={userId ?? ""}
                    template={active}
                    voided={forms.voidedByTemplate.get(active.id)}
                    jobId={jobId}
                    canSubmit={canSubmitTemplate(active)}
                    isSubmitting={forms.isSubmitting}
                    onSubmit={handleSubmit}
                    onClose={() => setActive(null)}
                />
            )}
        </>
    );
}
