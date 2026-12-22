"use client";

import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { format } from "date-fns";
import { Check, Clock, CreditCard, Send } from "lucide-react";
import { Card, CardContent } from "../../ui/card";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { LiveTimer } from "./live-timer";
import { SignaturePad } from "./signature-pad";
import { FieldPaymentStep } from "./field-payment-step";
import { JobTimeBreakdown } from "./job-time-breakdown";
import type { TechnicianJob } from "./types";

interface CloseoutTabProps {
    job: TechnicianJob;
    checklistCompleted: number;
    checklistRequired: number;
    signerName: string;
    setSignerName: Dispatch<SetStateAction<string>>;
    signatureDataUrl: string | null;
    setSignatureDataUrl: (value: string | null) => void;
    onSaveSignature: () => void;
    isSaving: boolean;
    onSendSummary: () => void;
    isSendingSummary: boolean;
    // Field closeout money step. `canInvoice` gates the action to completed/completable
    // jobs; `invoicedAt` (timestamp only, no amount) flips the UI to a "sent" state.
    canInvoice: boolean;
    invoicedAt?: string | null;
    onSendInvoice: () => void;
    isSendingInvoice: boolean;
}

/** One numbered closeout step: a round marker (number or tick), title, one
 *  line of state, and the step's own controls underneath. */
function Step({
    n,
    done,
    title,
    status,
    children,
    last = false,
}: {
    n: number;
    done: boolean;
    title: string;
    status: ReactNode;
    children?: ReactNode;
    last?: boolean;
}) {
    return (
        <li className="relative flex gap-3">
            {!last && <span className="absolute left-[15px] top-9 bottom-0 w-px bg-slate-200" aria-hidden="true" />}
            <span
                className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                    done ? "bg-emerald-500 text-white" : "border-2 border-slate-300 bg-white text-slate-500"
                }`}
            >
                {done ? <Check className="h-4 w-4" strokeWidth={3} /> : n}
            </span>
            <div className={`min-w-0 flex-1 space-y-3 ${last ? "" : "pb-6"}`}>
                <div>
                    <div className="font-semibold leading-8">{title}</div>
                    <div className="text-sm text-muted-foreground">{status}</div>
                </div>
                {children}
            </div>
        </li>
    );
}

export function CloseoutTab({
    job,
    checklistCompleted,
    checklistRequired,
    signerName,
    setSignerName,
    signatureDataUrl,
    setSignatureDataUrl,
    onSaveSignature,
    isSaving,
    onSendSummary,
    isSendingSummary,
    canInvoice,
    invoicedAt,
    onSendInvoice,
    isSendingInvoice,
}: CloseoutTabProps) {
    const checklistDone = checklistCompleted === checklistRequired;
    const signed = job.signatures.length > 0;
    // Once signed, the pad folds away behind "Capture another signature".
    const [resign, setResign] = useState(false);
    const showPad = !signed || resign;

    return (
        <div className="space-y-4">
            {/* Time on job: status-driven, never typed in by the tech. */}
            <Card>
                <CardContent className="flex items-center gap-3 p-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100">
                        <Clock className="h-5 w-5 text-slate-600" />
                    </span>
                    {job.timeSplit && (job.timeSplit.travelSeconds > 0 || job.timeSplit.onSiteSeconds > 0 || job.timeSplit.running) ? (
                        <JobTimeBreakdown split={job.timeSplit} />
                    ) : job.actualStart ? (
                        <div className="min-w-0">
                            <div className="text-xl font-semibold tabular-nums text-slate-900">
                                <LiveTimer start={job.actualStart} end={job.actualEnd} />
                            </div>
                            <div className="text-xs text-muted-foreground">
                                {job.actualEnd ? "Time since you set off" : "Clock running"} · started{" "}
                                {format(new Date(job.actualStart), "HH:mm")}
                            </div>
                        </div>
                    ) : (
                        <p className="text-sm text-muted-foreground">
                            The clock starts by itself when you start the route or arrive on site.
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardContent className="p-4 md:p-6">
                    <ol>
                        <Step
                            n={1}
                            done={checklistDone}
                            title="Checklist"
                            status={
                                checklistRequired === 0
                                    ? "No required checklist steps."
                                    : checklistDone
                                    ? `All ${checklistRequired} required steps done.`
                                    : `${checklistCompleted} of ${checklistRequired} required steps done. Finish the rest on the Work tab.`
                            }
                        />

                        <Step
                            n={2}
                            done={signed}
                            title="Customer sign-off"
                            status={
                                signed
                                    ? `Signed by ${job.signatures[0].signerName}, ${format(
                                          new Date(job.signatures[0].signedAt),
                                          "d MMM HH:mm"
                                      )}`
                                    : "Hand the phone to the customer to sign for the work."
                            }
                        >
                            {signed && (
                                <div className="flex flex-wrap items-end gap-3">
                                    <img
                                        src={job.signatures[0].signatureDataUrl}
                                        alt={`Signature from ${job.signatures[0].signerName}`}
                                        className="h-20 rounded-lg border bg-white p-2"
                                    />
                                    {!resign && (
                                        <Button variant="outline" className="h-10" onClick={() => setResign(true)}>
                                            Capture another signature
                                        </Button>
                                    )}
                                </div>
                            )}
                            {showPad && (
                                <div className="space-y-3 rounded-xl border p-3">
                                    <div className="space-y-1.5">
                                        <label htmlFor="signer-name" className="text-sm font-medium">
                                            Customer name
                                        </label>
                                        <Input
                                            id="signer-name"
                                            className="h-11"
                                            value={signerName}
                                            onChange={(event) => setSignerName(event.target.value)}
                                            placeholder="Who is signing for the work?"
                                        />
                                    </div>
                                    <SignaturePad onChange={setSignatureDataUrl} disabled={isSaving} />
                                    <Button
                                        className="h-12 w-full"
                                        onClick={() => {
                                            onSaveSignature();
                                            setResign(false);
                                        }}
                                        disabled={!signerName.trim() || !signatureDataUrl}
                                    >
                                        Save signature
                                    </Button>
                                </div>
                            )}
                        </Step>

                        <Step
                            n={3}
                            done={Boolean(job.summaryEmailedAt)}
                            title="Job summary to customer"
                            status={
                                job.summaryEmailedAt
                                    ? `Sent ${format(new Date(job.summaryEmailedAt), "d MMM HH:mm")}. Completing sends it too.`
                                    : "Work done, checklist and sign-off. Sent by itself when you complete; no prices shown."
                            }
                        >
                            <Button
                                variant="outline"
                                className="h-11 w-full sm:w-auto"
                                onClick={onSendSummary}
                                disabled={isSendingSummary}
                            >
                                <Send className="mr-2 h-4 w-4" />
                                {isSendingSummary
                                    ? "Sending…"
                                    : job.summaryEmailedAt
                                    ? "Re-send summary"
                                    : "Send summary now"}
                            </Button>
                        </Step>

                        {/* Money step: invoice + pay link in one tap. No amounts shown to the tech. */}
                        <Step
                            n={4}
                            done={Boolean(invoicedAt)}
                            title="Invoice and payment link"
                            status={
                                invoicedAt
                                    ? "Invoice sent with a link to pay online. Tap to re-send the link."
                                    : canInvoice
                                    ? "The office sets the pricing; this sends the invoice and a pay link."
                                    : "Available once the checklist and sign-off are done."
                            }
                        >
                            <Button
                                className="h-11 w-full sm:w-auto"
                                onClick={onSendInvoice}
                                disabled={!canInvoice || isSendingInvoice}
                            >
                                <CreditCard className="mr-2 h-4 w-4" />
                                {isSendingInvoice
                                    ? "Sending…"
                                    : invoicedAt
                                    ? "Re-send payment link"
                                    : "Send invoice & pay link"}
                            </Button>
                        </Step>

                        <Step
                            n={5}
                            last
                            done={Boolean(job.invoicePaid)}
                            title="Paid on site"
                            status={
                                job.invoicePaid
                                    ? "Payment recorded. The invoice is paid."
                                    : canInvoice
                                    ? "Took cash, an EFT or a card machine payment? Record it so the office doesn't chase the customer."
                                    : "Available once the checklist and sign-off are done."
                            }
                        >
                            {!job.invoicePaid && <FieldPaymentStep jobId={job.id} enabled={canInvoice} />}
                        </Step>
                    </ol>
                </CardContent>
            </Card>
        </div>
    );
}
