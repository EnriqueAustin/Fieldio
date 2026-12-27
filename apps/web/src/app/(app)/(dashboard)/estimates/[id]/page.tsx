"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
    ArrowLeft,
    Send,
    CheckCircle2,
    Briefcase,
    XCircle,
    Loader2,
    PenLine,
    Trash2,
    Pencil,
    Copy,
    Download,
    MessageSquare,
} from "lucide-react";
import api from "../../../../../lib/api";
import { Button } from "../../../../../components/ui/button";
import { Input } from "../../../../../components/ui/input";
import { Label } from "../../../../../components/ui/label";
import { StatusPill } from "../../../../../components/ui/status-pill";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "../../../../../components/ui/dialog";
import { discountText, grossSubtotal } from "../../../../../lib/discount";
import type { QuoteDeposit } from "../../../../../lib/deposit";
import { DepositCard } from "../../../../../components/estimates/deposit-card";
import { EstimateOptionsPanel } from "../../../../../components/estimates/estimate-options-panel";
import { CreateEstimateDialog } from "../../../../../components/estimates/create-estimate-dialog";
import { useToast } from "../../../../../hooks/use-toast";
import { DeclineQuoteDialog, QuoteViewedNote, declineReasonLabel } from "../../../../../components/estimates/quote-engagement";
import { JobTypeSelect } from "../../../../../components/jobs/job-type-select";
import { downloadFile } from "../../../../../lib/download";
import { quoteRef } from "../../../../../lib/doc-numbers";
import { formatZAR, formatDate, formatDateTime } from "../../../../../lib/utils";

interface LineItem {
    name: string;
    quantity: number;
    unitPrice: number;
    total: number;
    type?: string;
    sourceJobId?: string;
}

interface Estimate {
    id: string;
    number?: number | null;
    template?: { id: string; name: string } | null;
    status: string;
    subtotal: string | null;
    discountType: "PERCENT" | "AMOUNT" | null;
    discountValue: string | null;
    discountLabel: string | null;
    discountAmount: string;
    deposit: QuoteDeposit | null;
    tax: string | null;
    taxRate: string | null;
    taxLabel: string | null;
    total: string;
    items: LineItem[] | null;
    validUntil: string | null;
    sentAt: string | null;
    createdAt: string;
    signerName: string | null;
    signatureUrl: string | null;
    signedAt: string | null;
    jobId: string | null;
    firstViewedAt: string | null;
    lastViewedAt: string | null;
    viewCount: number;
    declineReason: string | null;
    declineNote: string | null;
    changesRequestedAt: string | null;
    changeRequestNote: string | null;
    customer: { id: string; name: string; email: string | null; phone: string | null };
}

export default function EstimateDetailPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const qc = useQueryClient();
    const { toast } = useToast();
    const [approving, setApproving] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [declining, setDeclining] = useState(false);
    const [editing, setEditing] = useState(false);
    const [signerName, setSignerName] = useState("");
    const openEditor = useSearchParams().get("edit") === "1";

    const { data, isLoading } = useQuery({
        queryKey: ["estimate", id],
        queryFn: () => api.get(`/finance/estimates/${id}`).then((r) => r.data.data.estimate as Estimate),
        enabled: !!id,
        // The customer can answer a sent quote at any moment.
        refetchInterval: (query) => (query.state.data?.status === "SENT" ? 30_000 : false),
    });

    const invalidate = () => {
        qc.invalidateQueries({ queryKey: ["estimate", id] });
        qc.invalidateQueries({ queryKey: ["estimates"] });
    };

    const [undelivered, setUndelivered] = useState<{ reason: string; url: string | null } | null>(null);
    const send = useMutation({
        mutationFn: () => api.post(`/finance/estimates/${id}/send`).then((r) => r.data.data),
        onSuccess: (res: { url: string | null; delivery?: { sent: boolean; notSentReason?: string } }) => {
            invalidate();
            if (res.delivery && !res.delivery.sent) {
                setUndelivered({ reason: res.delivery.notSentReason ?? "Nothing was sent.", url: res.url });
                toast({ title: "The customer did not get this quote", description: res.delivery.notSentReason, variant: "destructive" });
                return;
            }
            setUndelivered(null);
            toast({
                title: "Quote sent",
                description: res.url ? `Approval link: ${res.url}` : "Customer notified.",
            });
        },
        onError: (e: any) =>
            toast({ title: "Could not send", description: e?.response?.data?.message ?? "", variant: "destructive" }),
    });

    const approve = useMutation({
        mutationFn: () =>
            api.post(`/finance/estimates/${id}/approve`, {
                signerName,
                signatureUrl: `data:text/plain;charset=utf-8,${encodeURIComponent(signerName)}`,
            }),
        onSuccess: () => {
            invalidate();
            setApproving(false);
            setSignerName("");
            toast({ title: "Quote approved" });
        },
        onError: (e: any) =>
            toast({ title: "Could not approve", description: e?.response?.data?.message ?? "", variant: "destructive" }),
    });

    // Converting asks for the job type (it decides the required forms and
    // checklist) and, for a customer with several sites, where the job is.
    const [converting, setConverting] = useState(false);
    const [sites, setSites] = useState<{ id: string; label: string }[] | null>(null);
    const [siteId, setSiteId] = useState("");
    const [jobTypeId, setJobTypeId] = useState("");
    const startConvert = async () => {
        setJobTypeId(data?.template?.id ?? "");
        setSiteId("");
        setSites(null);
        setConverting(true);
        try {
            const customer = await api
                .get(`/customers/${data!.customer.id}`)
                .then((r) => r.data.data.customer as { properties?: { id: string; addressLine1: string; city: string; name?: string | null }[] });
            const list = (customer.properties ?? []).map((p) => ({ id: p.id, label: [p.name, p.addressLine1, p.city].filter(Boolean).join(", ") }));
            setSites(list);
            if (list.length === 1) setSiteId(list[0].id);
        } catch {
            setSites([]);
        }
    };

    const convert = useMutation({
        mutationFn: () =>
            api
                .post(`/finance/estimates/${id}/convert`, {
                    ...(siteId ? { propertyId: siteId } : {}),
                    ...(jobTypeId ? { templateId: jobTypeId } : {}),
                })
                .then((r) => r.data.data.job),
        onSuccess: (job: { id: string }) => {
            invalidate();
            setConverting(false);
            toast({ title: "Converted to job" });
            router.push(`/jobs/${job.id}`);
        },
        onError: (e: any) =>
            toast({ title: "Could not convert", description: e?.response?.data?.message ?? "", variant: "destructive" }),
    });

    const revise = useMutation({
        mutationFn: () => api.post(`/finance/estimates/${id}/revise`).then((r) => r.data.data.estimate as { id: string }),
        onSuccess: (draft) => {
            qc.invalidateQueries({ queryKey: ["estimates"] });
            toast({ title: "New draft created", description: "The original quote stays as it was." });
            router.push(`/estimates/${draft.id}?edit=1`);
        },
        onError: (e: any) =>
            toast({ title: "Could not revise", description: e?.response?.data?.message ?? "", variant: "destructive" }),
    });

    const decline = useMutation({
        mutationFn: (why: { reason?: string; note?: string }) => api.post(`/finance/estimates/${id}/decline`, why),
        onSuccess: () => {
            setDeclining(false);
            invalidate();
            toast({ title: "Quote declined" });
        },
        onError: (e: any) =>
            toast({ title: "Could not decline", description: e?.response?.data?.message ?? "", variant: "destructive" }),
    });

    const remove = useMutation({
        mutationFn: () => api.delete(`/finance/estimates/${id}`),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ["estimates"] });
            toast({ title: "Draft deleted" });
            router.push("/estimates");
        },
        onError: (e: any) =>
            toast({ title: "Could not delete the draft", description: e?.response?.data?.message ?? "", variant: "destructive" }),
    });

    const download = useMutation({
        mutationFn: () => downloadFile(`/finance/estimates/${id}/pdf`, `${quoteRef(data!)}.pdf`),
        onError: () => toast({ title: "Could not download the quote", description: "Please try again.", variant: "destructive" }),
    });

    const canEditNow = !!data && !data.jobId && ["DRAFT", "SENT", "EXPIRED"].includes(data.status);
    useEffect(() => {
        if (!openEditor || !canEditNow) return;
        setEditing(true);
        router.replace(`/estimates/${id}`);
    }, [openEditor, canEditNow, id, router]);

    if (isLoading || !data) {
        return (
            <div className="space-y-4">
                <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
                <div className="surface-card h-96 animate-pulse" />
            </div>
        );
    }

    const items = Array.isArray(data.items) ? data.items : [];
    const isTerminal = data.status === "APPROVED" || data.status === "DECLINED";
    const canEdit = !data.jobId && ["DRAFT", "SENT", "EXPIRED"].includes(data.status);
    // Mirrors the server rule: the valid-until day itself still counts.
    const isExpired =
        data.status === "EXPIRED" ||
        (data.status === "SENT" && !!data.validUntil && Date.now() > new Date(data.validUntil).getTime() + 86_400_000);

    // Legacy quotes (created before VAT was tracked) have no subtotal — show the
    // stored total as-is. Otherwise show the Subtotal / VAT / Total breakdown.
    const isLegacy = data.subtotal == null;
    const subtotal = grossSubtotal(data);
    const discountAmount = Number(data.discountAmount ?? 0);
    const tax = Number(data.tax ?? 0);
    const taxRate = Number(data.taxRate ?? 0);
    const taxLabel = data.taxLabel ?? "VAT";
    const vatRegistered = !isLegacy && taxRate > 0;

    return (
        <div className="space-y-6">
            <Link
                href="/estimates"
                className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition"
            >
                <ArrowLeft className="h-4 w-4" />
                Back to quotes
            </Link>

            {undelivered && (
                <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <p className="font-medium">The customer did not get this quote. {undelivered.reason}</p>
                    {undelivered.url && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                            <span>You can also give them this link yourself:</span>
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                    navigator.clipboard
                                        .writeText(undelivered.url!)
                                        .then(() => toast({ title: "Link copied" }))
                                        .catch(() => toast({ title: "Copy this link", description: undelivered.url! }))
                                }
                            >
                                Copy quote link
                            </Button>
                        </div>
                    )}
                </div>
            )}

            {data.changesRequestedAt && !isTerminal && (
                <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <p className="flex items-center gap-1.5 font-medium">
                        <MessageSquare className="h-4 w-4 shrink-0" />
                        {data.customer.name} asked for a change on {formatDateTime(data.changesRequestedAt)}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words">“{data.changeRequestNote}”</p>
                    <p className="mt-2 text-xs">Edit the lines and send the quote again. Follow-up messages are paused until you do.</p>
                </div>
            )}

            <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                <div>
                    <div className="flex items-center gap-3">
                        <h1 className="page-title">Quote {quoteRef(data)}</h1>
                        <StatusPill status={data.status} />
                    </div>
                    <p className="page-subtitle">
                        {data.customer.name}
                        {data.customer.email ? ` · ${data.customer.email}` : ""}
                        {data.template ? ` · ${data.template.name}` : ""}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {isExpired && (
                        <span className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
                            Expired {formatDate(data.validUntil)}. Check the prices, then re-send to renew it.
                        </span>
                    )}
                    {!isTerminal && (
                        <Button variant={isExpired ? "default" : "outline"} onClick={() => send.mutate()} disabled={send.isPending} className="gap-1.5">
                            {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                            {isExpired ? "Re-send to renew" : "Send approval link"}
                        </Button>
                    )}
                    <Button variant="outline" onClick={() => download.mutate()} disabled={download.isPending} className="gap-1.5">
                        {download.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                        Download PDF
                    </Button>
                    {(data.status === "DECLINED" || isExpired) && (
                        <Button variant="outline" onClick={() => revise.mutate()} disabled={revise.isPending} className="gap-1.5">
                            {revise.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
                            Revise as new draft
                        </Button>
                    )}
                    {!isTerminal && !isExpired && (
                        <Button onClick={() => setApproving(true)} className="gap-1.5">
                            <PenLine className="h-4 w-4" />
                            Approve
                        </Button>
                    )}
                    {data.status === "APPROVED" && !data.jobId && (
                        <Button onClick={startConvert} disabled={convert.isPending} className="gap-1.5">
                            {convert.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Briefcase className="h-4 w-4" />}
                            Convert to job
                        </Button>
                    )}

                    {data.jobId && (
                        <Button asChild variant="outline" className="gap-1.5">
                            <Link href={`/jobs/${data.jobId}`}>
                                <Briefcase className="h-4 w-4" />
                                View job
                            </Link>
                        </Button>
                    )}
                    {data.status === "DRAFT" && !data.sentAt && !data.jobId && (
                        <Button
                            variant="ghost"
                            onClick={() => setDeleting(true)}
                            className="gap-1.5 text-rose-600 hover:text-rose-700"
                        >
                            <Trash2 className="h-4 w-4" />
                            Delete draft
                        </Button>
                    )}
                    {!isTerminal && (
                        <Button
                            variant="ghost"
                            onClick={() => setDeclining(true)}
                            className="gap-1.5 text-rose-600 hover:text-rose-700"
                        >
                            <XCircle className="h-4 w-4" />
                            Decline
                        </Button>
                    )}
                </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
                <div className="surface-card p-4">
                    <div className="text-xs text-muted-foreground">Total{vatRegistered ? " (incl. VAT)" : ""}</div>
                    <div className="text-2xl font-bold mt-0.5">{formatZAR(Number(data.total))}</div>
                    {isLegacy && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">VAT not itemised</div>
                    )}
                </div>
                <div className="surface-card p-4">
                    <div className="text-xs text-muted-foreground">Created</div>
                    <div className="text-sm font-medium mt-1">{formatDate(data.createdAt)}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                        {data.sentAt ? `Sent ${formatDate(data.sentAt)}` : "Not sent yet"}
                    </div>
                    <QuoteViewedNote quote={data} className="mt-1 text-xs" />
                </div>
                <div className="surface-card p-4">
                    <div className="text-xs text-muted-foreground">Valid until</div>
                    <div className="text-sm font-medium mt-1">{formatDate(data.validUntil)}</div>
                    {data.status === "DECLINED" && (declineReasonLabel(data.declineReason) || data.declineNote) && (
                        <div className="text-xs text-rose-700 mt-0.5">
                            Declined{declineReasonLabel(data.declineReason) ? `: ${declineReasonLabel(data.declineReason)!.toLowerCase()}` : ""}
                            {data.declineNote && <span className="block text-muted-foreground">“{data.declineNote}”</span>}
                        </div>
                    )}
                </div>
            </div>

            {data.signerName && (
                <div className="surface-card p-4 space-y-3">
                    <div className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" /> Signed by {data.signerName}
                    </div>
                    <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <div>
                            <dt className="text-xs text-muted-foreground">Signed on</dt>
                            <dd className="font-medium">{formatDateTime(data.signedAt)}</dd>
                        </div>
                        <div>
                            <dt className="text-xs text-muted-foreground">Total signed{vatRegistered ? " (incl. VAT)" : ""}</dt>
                            <dd className="font-medium tabular-nums">{formatZAR(Number(data.total))}</dd>
                        </div>
                    </dl>
                    {data.signatureUrl && /^(data:image\/|https?:)/.test(data.signatureUrl) ? (
                        <img
                            src={data.signatureUrl}
                            alt={`Signature of ${data.signerName}`}
                            className="max-h-28 max-w-full rounded-md border border-border bg-white p-2"
                        />
                    ) : (
                        <p className="text-xs text-muted-foreground">Accepted by the office on the customer&apos;s behalf, with the name typed in.</p>
                    )}
                </div>
            )}

            <CreateEstimateDialog
                open={editing}
                onOpenChange={setEditing}
                onCreated={() => invalidate()}
                editQuote={{
                    id: data.id,
                    customerId: data.customer.id,
                    customerName: data.customer.name,
                    items: data.items,
                    discount: data.discountType ? { type: data.discountType, value: data.discountValue ?? 0, label: data.discountLabel } : null,
                    deposit: data.deposit,
                    extraWork: items.some((i) => i.sourceJobId),
                    validUntil: data.validUntil,
                    status: data.status,
                    template: data.template ?? null,
                }}
            />

            <Dialog open={converting} onOpenChange={setConverting}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Create job from quote</DialogTitle>
                        <DialogDescription>The job gets the quote&apos;s line items.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="convert-job-type">Job type</Label>
                            <JobTypeSelect id="convert-job-type" value={jobTypeId} onChange={setJobTypeId} current={data.template} />
                            {!jobTypeId && (
                                <p className="text-xs text-amber-700">
                                    Without a job type, no checklist or required form (such as a CoC) applies to this job. You can set it later on the job.
                                </p>
                            )}
                        </div>
                        {sites === null ? (
                            <div className="text-sm text-muted-foreground">Loading sites…</div>
                        ) : sites.length > 1 ? (
                            <div className="space-y-1.5">
                                <Label htmlFor="convert-site">Site</Label>
                                <select
                                    id="convert-site"
                                    value={siteId}
                                    onChange={(e) => setSiteId(e.target.value)}
                                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                                >
                                    <option value="">Choose a site…</option>
                                    {sites.map((s) => (
                                        <option key={s.id} value={s.id}>
                                            {s.label}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        ) : null}
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setConverting(false)}>
                            Cancel
                        </Button>
                        <Button
                            disabled={sites === null || (sites.length > 1 && !siteId) || convert.isPending}
                            onClick={() => convert.mutate()}
                        >
                            {convert.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Create job
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Line items */}
            <div className="surface-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-border/60 bg-slate-50/70 px-5 py-2 text-sm font-medium">
                    Line items
                    {canEdit && (
                        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing(true)}>
                            <Pencil className="h-3.5 w-3.5" /> Edit lines
                        </Button>
                    )}
                </div>
                {items.length === 0 ? (
                    <div className="flex items-center justify-between gap-3 px-5 py-6 text-sm text-muted-foreground">
                        <span>No line items yet.</span>
                        {canEdit && (
                            <Button size="sm" onClick={() => setEditing(true)}>
                                Add lines
                            </Button>
                        )}
                    </div>
                ) : (
                    <>
                        <div className="divide-y divide-border/60">
                            {items.map((item, i) => (
                                <div key={i} className="flex items-center justify-between px-5 py-3 text-sm">
                                    <span className="truncate">
                                        {item.name} <span className="text-muted-foreground">× {item.quantity}</span>
                                    </span>
                                    <span className="font-medium">{formatZAR(Number(item.total))}</span>
                                </div>
                            ))}
                        </div>
                        {isLegacy ? (
                            <div className="px-5 py-3 border-t border-border/60 bg-slate-50/70 flex items-center justify-between text-sm">
                                <span className="text-muted-foreground">Total</span>
                                <span className="font-semibold">{formatZAR(Number(data.total))}</span>
                            </div>
                        ) : (
                            <div className="px-5 py-3 border-t border-border/60 bg-slate-50/70 space-y-1 text-sm">
                                <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground">Subtotal (excl. VAT)</span>
                                    <span className="font-medium tabular-nums">{formatZAR(subtotal)}</span>
                                </div>
                                {discountAmount > 0 && (
                                    <div className="flex items-center justify-between gap-4">
                                        <span className="min-w-0 break-words text-muted-foreground">{discountText(data)}</span>
                                        <span className="shrink-0 font-medium tabular-nums">-{formatZAR(discountAmount)}</span>
                                    </div>
                                )}
                                {vatRegistered && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-muted-foreground">{taxLabel} @ {taxRate}%</span>
                                        <span className="font-medium tabular-nums">{formatZAR(tax)}</span>
                                    </div>
                                )}
                                <div className="flex items-center justify-between border-t border-border/60 pt-1">
                                    <span className="font-medium">Total{vatRegistered ? " (incl. VAT)" : ""}</span>
                                    <span className="font-bold tabular-nums">{formatZAR(Number(data.total))}</span>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </div>

            {data.deposit && <DepositCard estimateId={data.id} status={data.status} deposit={data.deposit} />}

            {/* Good / Better / Best options */}
            <div className="surface-card p-5">
                <EstimateOptionsPanel estimateId={data.id} />
            </div>

            <DeclineQuoteDialog
                open={declining}
                onOpenChange={setDeclining}
                pending={decline.isPending}
                onConfirm={(why) => decline.mutate(why)}
            />

            <Dialog open={deleting} onOpenChange={setDeleting}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Delete this draft?</DialogTitle>
                        <DialogDescription>
                            {quoteRef(data)} for {data.customer.name} was never sent. Deleting it can&apos;t be undone.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="flex justify-end gap-2">
                        <Button variant="outline" onClick={() => setDeleting(false)}>
                            Keep it
                        </Button>
                        <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>
                            {remove.isPending ? "Deleting…" : "Delete draft"}
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog open={approving} onOpenChange={setApproving}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Approve quote</DialogTitle>
                        <DialogDescription>
                            Capture the customer&apos;s name as an on-file acceptance signature.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="signer">Signer name</Label>
                        <Input
                            id="signer"
                            placeholder="e.g. Jane Dlamini"
                            value={signerName}
                            onChange={(e) => setSignerName(e.target.value)}
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setApproving(false)}>
                            Cancel
                        </Button>
                        <Button
                            disabled={signerName.trim().length < 2 || approve.isPending}
                            onClick={() => approve.mutate()}
                        >
                            {approve.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Approve quote
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
