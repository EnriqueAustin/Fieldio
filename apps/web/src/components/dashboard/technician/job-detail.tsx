"use client";

import { useRef, useState } from "react";
import { Check, ChevronLeft, Navigation, Pause } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import { ActiveJobHeader } from "./active-job-header";
import { WorkTab } from "./work-tab";
import { MediaTab } from "./media-tab";
import { CloseoutTab } from "./closeout-tab";
import { PauseReasonSheet } from "./pause-reason-sheet";
import { getPrimaryAction, getSecondaryAction, type PriceBookItem, type TechnicianJob } from "./types";
import { isSending } from "./field-send";
import { useJobForms } from "./use-forms";
import type { useLineItems } from "./use-line-items";
import type { useFieldQuote } from "./use-field-quote";
import type { useFieldInvoice } from "./use-field-invoice";
import type { useExpenses } from "./use-expenses";
import type { useJobNotes } from "./use-notes";
import type { useJobPhotos } from "./use-photos";
import type { useSignature } from "./use-signature";
import type { useJobSummary } from "./use-job-summary";
import type { useJobProgress } from "./use-job-progress";

export type JobDetailTab = "work" | "media" | "closeout";

interface JobDetailProps {
    job: TechnicianJob;
    checklistCompleted: number;
    checklistRequired: number;
    canComplete: boolean;
    nextStatus: TechnicianJob["status"] | null;
    mapsHref: string;
    priceBookItems: PriceBookItem[];
    fieldQuotingEnabled: boolean;
    lineItems: ReturnType<typeof useLineItems>;
    quote: ReturnType<typeof useFieldQuote>;
    expenses: ReturnType<typeof useExpenses>;
    notes: ReturnType<typeof useJobNotes>;
    photos: ReturnType<typeof useJobPhotos>;
    signature: ReturnType<typeof useSignature>;
    summaryMutation: ReturnType<typeof useJobSummary>;
    fieldInvoice: ReturnType<typeof useFieldInvoice>;
    statusMutation: ReturnType<typeof useJobProgress>["statusMutation"];
    checklistMutation: ReturnType<typeof useJobProgress>["checklistMutation"];
    quoteSending: boolean;
    // When rendered as the mobile full-screen view: show a back button + sticky
    // action bar. On desktop the status button stays in the header.
    mobile?: boolean;
    onBack?: () => void;
    // Tab to open on (e.g. "closeout" from the home "Finish closeout" button).
    initialTab?: JobDetailTab;
}

export function JobDetail({
    job,
    checklistCompleted,
    checklistRequired,
    canComplete,
    nextStatus,
    mapsHref,
    priceBookItems,
    fieldQuotingEnabled,
    lineItems,
    quote,
    expenses,
    notes,
    photos,
    signature,
    summaryMutation,
    fieldInvoice,
    statusMutation,
    checklistMutation,
    quoteSending,
    mobile = false,
    onBack,
    initialTab = "work",
}: JobDetailProps) {
    const tabsRef = useRef<HTMLDivElement>(null);
    const [pauseOpen, setPauseOpen] = useState(false);
    const changeStatus = (status: TechnicianJob["status"]) => {
        if (status === "PAUSED") {
            setPauseOpen(true);
            return;
        }
        statusMutation.mutate({ jobId: job.id, status });
    };
    // A required-before-completion form (e.g. a CoC template the office flagged)
    // extends the existing checklist+signature gate. Shares the FormsCard query
    // cache, so this adds no extra fetch.
    const { requiredPending: requiredFormsPending } = useJobForms(job.id);
    const effectiveCanComplete = canComplete && !requiredFormsPending;

    const canInvoice = job.status === "COMPLETED" || effectiveCanComplete;
    const primary = getPrimaryAction(job);
    const secondary = getSecondaryAction(job);
    const primaryDisabled = primary?.nextStatus === "COMPLETED" && !effectiveCanComplete;
    // When checklist + signature are done but a required form is still outstanding,
    // point the tech at the real blocker.
    const blockReason =
        canComplete && requiredFormsPending
            ? "Submit the required compliance form in the Work tab before completing this job."
            : undefined;

    return (
        <div className={mobile ? "space-y-4 pb-40" : "space-y-6"}>
            {mobile && onBack && (
                <button
                    type="button"
                    onClick={onBack}
                    className="inline-flex h-11 items-center gap-1 pr-3 -ml-1 text-sm font-medium text-muted-foreground active:scale-95"
                >
                    <ChevronLeft className="h-5 w-5" />
                    All jobs
                </button>
            )}

            <ActiveJobHeader
                job={job}
                nextStatus={nextStatus}
                canComplete={effectiveCanComplete}
                blockReason={blockReason}
                mapsHref={mapsHref}
                onChangeStatus={changeStatus}
                hideStatusButton={mobile}
            />

            <Tabs
                defaultValue={initialTab}
                onValueChange={() => {
                    // Each tab is a distinct step (audit P2 #11): reset to the tab bar
                    // on switch so a deep scroll in one tab doesn't carry into the next.
                    if (mobile) {
                        requestAnimationFrame(() =>
                            tabsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
                        );
                    }
                }}
            >
                <TabsList ref={tabsRef} className="grid h-[52px] w-full grid-cols-3">
                    <TabsTrigger className="min-h-[44px] gap-1.5" value="work">
                        Work
                        {checklistRequired > 0 && (
                            <span
                                className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                                    checklistCompleted === checklistRequired
                                        ? "bg-emerald-100 text-emerald-700"
                                        : "bg-slate-200 text-slate-600"
                                }`}
                            >
                                {checklistCompleted}/{checklistRequired}
                            </span>
                        )}
                    </TabsTrigger>
                    <TabsTrigger className="min-h-[44px] gap-1.5" value="media">
                        Media
                        {job.photos.length > 0 && (
                            <span className="rounded-full bg-slate-200 px-1.5 text-[11px] font-semibold tabular-nums text-slate-600">
                                {job.photos.length}
                            </span>
                        )}
                    </TabsTrigger>
                    <TabsTrigger className="min-h-[44px] gap-1.5" value="closeout">
                        Done
                        {job.signatures.length > 0 && (
                            <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        )}
                    </TabsTrigger>
                </TabsList>

                <TabsContent value="work" className="space-y-4">
                    <WorkTab
                        job={job}
                        priceBookItems={priceBookItems}
                        lineItems={lineItems}
                        quote={quote}
                        expenses={expenses}
                        onToggleChecklist={(checkId, isCompleted) =>
                            checklistMutation.mutate({ jobId: job.id, checkId, isCompleted })
                        }
                        onSendQuote={() => quote.sendQuote(job.id)}
                        isSendingQuote={quoteSending}
                        fieldQuotingEnabled={fieldQuotingEnabled}
                    />
                </TabsContent>

                <TabsContent value="media" className="space-y-4">
                    <MediaTab
                        job={job}
                        notes={notes}
                        photos={photos}
                        onSaveNote={() => notes.saveNote(job.id)}
                    />
                </TabsContent>

                <TabsContent value="closeout">
                    <CloseoutTab
                        job={job}
                        checklistCompleted={checklistCompleted}
                        checklistRequired={checklistRequired}
                        signerName={signature.signerName}
                        setSignerName={signature.setSignerName}
                        signatureDataUrl={signature.signatureDataUrl}
                        setSignatureDataUrl={signature.setSignatureDataUrl}
                        onSaveSignature={() => signature.saveSignature(job.id)}
                        // Don't show "Saving…"/"Sending…" forever while the mutation sits
                        // paused offline — only while a request is actually in flight.
                        isSaving={isSending(signature.signatureMutation)}
                        onSendSummary={() => summaryMutation.mutate({ jobId: job.id })}
                        // Don't show "Sending…" forever while the mutation sits paused
                        // offline — only while a request is actually in flight.
                        isSendingSummary={isSending(summaryMutation)}
                        canInvoice={canInvoice}
                        invoicedAt={job.invoicedAt}
                        onSendInvoice={() => fieldInvoice.sendInvoice(job.id)}
                        isSendingInvoice={isSending(fieldInvoice.invoiceMutation)}
                    />
                </TabsContent>
            </Tabs>

            {/* Sticky primary status action — always thumb-reachable above the bottom nav. */}
            {mobile && (
                <div className="fixed inset-x-0 bottom-[var(--mobile-nav-h)] z-40 border-t border-border bg-background/95 px-4 pb-3 pt-2 backdrop-blur md:hidden">
                    {primaryDisabled && (
                        <p className="mb-1.5 text-center text-xs text-amber-700">
                            {blockReason ?? "Finish the required checklist items and capture a signature to complete."}
                        </p>
                    )}
                    <div className="flex gap-2">
                        {primary ? (
                            <button
                                type="button"
                                // Never blocked by an earlier change that is still syncing: the
                                // FIFO field-ops queue orders it behind that one, and the
                                // optimistic status has already advanced `primary`.
                                disabled={primaryDisabled}
                                onClick={() => changeStatus(primary.nextStatus)}
                                className="flex min-h-[52px] flex-1 items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground transition active:scale-[0.99] disabled:opacity-50"
                            >
                                {primary.label}
                            </button>
                        ) : (
                            <button
                                type="button"
                                disabled
                                className="min-h-[52px] flex-1 rounded-xl bg-emerald-600 text-base font-semibold text-white disabled:opacity-70"
                            >
                                Job completed
                            </button>
                        )}
                        {secondary && (
                            <button
                                type="button"
                                aria-label={secondary.label}
                                onClick={() => changeStatus(secondary.nextStatus)}
                                className="flex min-h-[52px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-4 text-sm font-semibold transition active:scale-[0.99]"
                            >
                                {secondary.nextStatus === "PAUSED" ? (
                                    <>
                                        <Pause className="h-4 w-4" />
                                        Pause
                                    </>
                                ) : (
                                    <>
                                        {secondary.nextStatus === "EN_ROUTE" && <Navigation className="h-4 w-4" />}
                                        {secondary.label}
                                    </>
                                )}
                            </button>
                        )}
                    </div>
                </div>
            )}

            <PauseReasonSheet
                open={pauseOpen}
                onOpenChange={setPauseOpen}
                onPause={(pause) => statusMutation.mutate({ jobId: job.id, status: "PAUSED", pause })}
            />
        </div>
    );
}
