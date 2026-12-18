"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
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
    Pencil,
} from "lucide-react";
import api from "../../../../lib/api";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Label } from "../../../../components/ui/label";
import { StatusPill } from "../../../../components/ui/status-pill";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "../../../../components/ui/dialog";
import { EstimateOptionsPanel } from "../../../../components/estimates/estimate-options-panel";
import { CreateEstimateDialog } from "../../../../components/estimates/create-estimate-dialog";
import { useToast } from "../../../../hooks/use-toast";
import { DeclineQuoteDialog, QuoteViewedNote, declineReasonLabel } from "../../../../components/estimates/quote-engagement";

interface LineItem {
    name: string;
    quantity: number;
    unitPrice: number;
    total: number;
    type?: string;
}

interface Estimate {
    id: string;
    status: string;
    subtotal: string | null;
    tax: string | null;
    taxRate: string | null;
    taxLabel: string | null;
    total: string;
    items: LineItem[] | null;
    validUntil: string | null;
    sentAt: string | null;
    createdAt: string;
    signerName: string | null;
    signedAt: string | null;
    jobId: string | null;
    firstViewedAt: string | null;
    lastViewedAt: string | null;
    viewCount: number;
    declineReason: string | null;
    declineNote: string | null;
    customer: { id: string; name: string; email: string | null; phone: string | null };
}

function formatCurrency(val: number) {
    return new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(val);
}

function formatDate(d: string | null) {
    if (!d) return "—";
    return new Date(d).toLocaleDateString("en-ZA", { day: "2-digit", month: "short", year: "numeric" });
}

export default function EstimateDetailPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const qc = useQueryClient();
    const { toast } = useToast();
    const [approving, setApproving] = useState(false);
    const [declining, setDeclining] = useState(false);
    const [editing, setEditing] = useState(false);
    const [signerName, setSignerName] = useState("");

    const { data, isLoading } = useQuery({
        queryKey: ["estimate", id],
        queryFn: () => api.get(`/finance/estimates/${id}`).then((r) => r.data.data.estimate as Estimate),
        enabled: !!id,
    });

    const invalidate = () => {
        qc.invalidateQueries({ queryKey: ["estimate", id] });
        qc.invalidateQueries({ queryKey: ["estimates"] });
    };

    const send = useMutation({
        mutationFn: () => api.post(`/finance/estimates/${id}/send`).then((r) => r.data.data),
        onSuccess: (res: { url: string | null }) => {
            invalidate();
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

    // Customers with several sites must pick where the job is.
    const [sitePicker, setSitePicker] = useState<{ id: string; label: string }[] | null>(null);
    const [siteId, setSiteId] = useState("");
    const startConvert = async () => {
        try {
            const customer = await api
                .get(`/customers/${data!.customer.id}`)
                .then((r) => r.data.data.customer as { properties?: { id: string; addressLine1: string; city: string; name?: string | null }[] });
            const sites = customer.properties ?? [];
            if (sites.length > 1) {
                setSitePicker(sites.map((p) => ({ id: p.id, label: [p.name, p.addressLine1, p.city].filter(Boolean).join(", ") })));
                setSiteId("");
                return;
            }
            convert.mutate(sites[0]?.id);
        } catch {
            convert.mutate(undefined);
        }
    };

    const convert = useMutation({
        mutationFn: (propertyId?: string) =>
            api
                .post(`/finance/estimates/${id}/convert`, propertyId ? { propertyId } : {})
                .then((r) => r.data.data.job),
        onSuccess: (job: { id: string }) => {
            invalidate();
            toast({ title: "Converted to job" });
            router.push(`/jobs/${job.id}`);
        },
        onError: (e: any) =>
            toast({ title: "Could not convert", description: e?.response?.data?.message ?? "", variant: "destructive" }),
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
    const subtotal = Number(data.subtotal ?? data.total);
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

            <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                <div>
                    <div className="flex items-center gap-3">
                        <h1 className="page-title">Quote #{data.id.slice(0, 8)}</h1>
                        <StatusPill status={data.status} />
                    </div>
                    <p className="page-subtitle">
                        {data.customer.name}
                        {data.customer.email ? ` · ${data.customer.email}` : ""}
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
                    {sitePicker && (
                        <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/60 p-2 sm:w-auto">
                            <span className="text-sm font-medium">Which site?</span>
                            <select
                                aria-label="Job site"
                                value={siteId}
                                onChange={(e) => setSiteId(e.target.value)}
                                className="h-9 max-w-[280px] rounded-md border border-input bg-background px-2 text-sm"
                            >
                                <option value="">Choose a site…</option>
                                {sitePicker.map((s) => (
                                    <option key={s.id} value={s.id}>
                                        {s.label}
                                    </option>
                                ))}
                            </select>
                            <Button
                                size="sm"
                                disabled={!siteId || convert.isPending}
                                onClick={() => {
                                    convert.mutate(siteId);
                                    setSitePicker(null);
                                }}
                            >
                                Create job
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setSitePicker(null)}>
                                Cancel
                            </Button>
                        </div>
                    )}
                    {data.jobId && (
                        <Button asChild variant="outline" className="gap-1.5">
                            <Link href={`/jobs/${data.jobId}`}>
                                <Briefcase className="h-4 w-4" />
                                View job
                            </Link>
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
                    <div className="text-2xl font-bold mt-0.5">{formatCurrency(Number(data.total))}</div>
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
                    {data.signerName && (
                        <div className="text-xs text-emerald-600 mt-0.5 inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3" /> Signed by {data.signerName}
                        </div>
                    )}
                </div>
            </div>

            <CreateEstimateDialog
                open={editing}
                onOpenChange={setEditing}
                onCreated={() => invalidate()}
                editQuote={{
                    id: data.id,
                    customerId: data.customer.id,
                    customerName: data.customer.name,
                    items: data.items,
                    validUntil: data.validUntil,
                    status: data.status,
                }}
            />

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
                                    <span className="font-medium">{formatCurrency(Number(item.total))}</span>
                                </div>
                            ))}
                        </div>
                        {isLegacy ? (
                            <div className="px-5 py-3 border-t border-border/60 bg-slate-50/70 flex items-center justify-between text-sm">
                                <span className="text-muted-foreground">Total</span>
                                <span className="font-semibold">{formatCurrency(Number(data.total))}</span>
                            </div>
                        ) : (
                            <div className="px-5 py-3 border-t border-border/60 bg-slate-50/70 space-y-1 text-sm">
                                <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground">Subtotal (excl. VAT)</span>
                                    <span className="font-medium tabular-nums">{formatCurrency(subtotal)}</span>
                                </div>
                                {vatRegistered && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-muted-foreground">{taxLabel} @ {taxRate}%</span>
                                        <span className="font-medium tabular-nums">{formatCurrency(tax)}</span>
                                    </div>
                                )}
                                <div className="flex items-center justify-between border-t border-border/60 pt-1">
                                    <span className="font-medium">Total{vatRegistered ? " (incl. VAT)" : ""}</span>
                                    <span className="font-bold tabular-nums">{formatCurrency(Number(data.total))}</span>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </div>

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
