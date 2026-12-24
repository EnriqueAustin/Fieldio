"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { discountText, grossSubtotal } from "@/lib/discount";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { FileText, Briefcase, Clock, CheckCircle2, XCircle, AlertCircle, CreditCard, CalendarClock, Wallet, Phone, Mail, ChevronRight, Download, MessageSquare } from "lucide-react";
import { API_BASE, apiErrorMessage, formatDate, quoteRef, rand, telHref } from "./portal-shared";
import { JobDetailSheet, STATUS_TEXT } from "./job-detail-sheet";
import { QuoteLines } from "./quote-lines";
import type { QuoteLine } from "./quote-lines";
import { FinancingSheet, FinancingStatusNote, lowestMonthly } from "./financing-sheet";
import type { FinancingApplicationSummary, FinancingOffer } from "./financing-sheet";
import { RescheduleSheet, formatWindow } from "./reschedule-sheet";
import { RequestChangeSheet } from "./request-change-sheet";
import { DepositPanel, type DepositReturn, type PortalDeposit } from "./deposit-panel";
import { MessagingPreferences, type PortalMessaging } from "./messaging-preferences";
import { LegalLinks } from '@/components/public/legal-links';

const DECLINE_REASONS = [
    { value: "TOO_EXPENSIVE", label: "Too expensive" },
    { value: "CHOSE_SOMEONE_ELSE", label: "Went with someone else" },
    { value: "NOT_NEEDED", label: "No longer needed" },
    { value: "TIMING", label: "Bad timing" },
    { value: "OTHER", label: "Other reason" },
];

const DEPOSIT_WAIT_MS = 120_000;
const SIGNATURE_EXPORT_WIDTH = 400;
const SIGNATURE_MAX_CHARS = 200_000;

/** Downscaled export so the upload stays small on mobile data; JPEG only if the PNG is still large. */
function exportSignature(canvas: HTMLCanvasElement): string {
    const scale = Math.min(1, SIGNATURE_EXPORT_WIDTH / canvas.width);
    const small = document.createElement("canvas");
    small.width = Math.round(canvas.width * scale);
    small.height = Math.round(canvas.height * scale);
    const ctx = small.getContext("2d");
    if (!ctx) return canvas.toDataURL("image/jpeg", 0.7);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, small.width, small.height);
    ctx.drawImage(canvas, 0, 0, small.width, small.height);
    const png = small.toDataURL("image/png");
    return png.length <= SIGNATURE_MAX_CHARS ? png : small.toDataURL("image/jpeg", 0.7);
}

/** Lightweight finger/mouse signature pad for the public portal (no app deps). */
function PortalSignaturePad({ onChange }: { onChange: (value: string | null) => void }) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const drawing = useRef(false);
    const hasStroke = useRef(false);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#0f172a";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }, []);

    const pt = (e: ReactPointerEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current!;
        const rect = canvas.getBoundingClientRect();
        return {
            x: (e.clientX - rect.left) * (canvas.width / rect.width),
            y: (e.clientY - rect.top) * (canvas.height / rect.height),
        };
    };

    const begin = (e: ReactPointerEvent<HTMLCanvasElement>) => {
        const ctx = canvasRef.current?.getContext("2d");
        if (!ctx) return;
        const p = pt(e);
        drawing.current = true;
        canvasRef.current!.setPointerCapture(e.pointerId);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
    };
    const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
        if (!drawing.current) return;
        const ctx = canvasRef.current?.getContext("2d");
        if (!ctx) return;
        const p = pt(e);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        hasStroke.current = true;
    };
    const end = () => {
        if (!drawing.current) return;
        drawing.current = false;
        onChange(hasStroke.current ? exportSignature(canvasRef.current!) : null);
    };
    const clear = () => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        hasStroke.current = false;
        onChange(null);
    };

    return (
        <div className="space-y-2">
            <canvas
                ref={canvasRef}
                width={800}
                height={240}
                className="h-40 w-full rounded-xl border border-dashed border-slate-300 bg-white touch-none"
                onPointerDown={begin}
                onPointerMove={move}
                onPointerUp={end}
                onPointerLeave={end}
            />
            <button type="button" onClick={clear} className="text-xs font-medium text-slate-500 hover:text-slate-900">
                Clear signature
            </button>
        </div>
    );
}

type PortalTab = "jobs" | "invoices" | "estimates";
const TAB_LABELS: Record<PortalTab, string> = { jobs: "Jobs", invoices: "Invoices", estimates: "Quotes" };

interface PortalData {
    company?: { name: string | null; phone: string | null; email: string | null; logoDataUrl: string | null };
    customer: { id: string; name: string; email: string | null; phone: string | null };
    messaging: PortalMessaging;
    jobs: Array<{
        id: string; title: string; status: string; priority: string;
        scheduledStart: string | null; scheduledEnd?: string | null; canReschedule?: boolean; actualEnd: string | null; createdAt: string;
        property: { addressLine1: string; city: string };
        tech: { firstName: string | null } | null;
    }>;
    estimates: Array<{
        id: string; number?: number | null; status: string;
        subtotal: string | null; tax: string | null; taxRate: string | null; taxLabel: string | null;
        discountType?: "PERCENT" | "AMOUNT" | null; discountValue?: string | null; discountLabel?: string | null; discountAmount?: string;
        deposit?: PortalDeposit | null;
        total: string; revision?: string; validUntil: string | null; createdAt: string;
        changesRequestedAt?: string | null; changeRequestNote?: string | null;
        items: QuoteLine[];
        options: Array<{ id: string; name: string; description: string | null; total: string; accepted: boolean; items: QuoteLine[] }>;
        financingOffers?: FinancingOffer[];
        financingApplication?: FinancingApplicationSummary | null;
    }>;
    invoices: Array<{
        id: string; invoiceNumber: string | null; status: string;
        total: string; balance: string; dueDate: string | null; paidAt: string | null; publicToken: string | null;
    }>;
}

const statusIcon: Record<string, React.ReactNode> = {
    COMPLETED: <CheckCircle2 className="h-4 w-4 text-emerald-500" />,
    CANCELED: <XCircle className="h-4 w-4 text-rose-500" />,
    EN_ROUTE: <Clock className="h-4 w-4 text-blue-500" />,
    ON_SITE: <AlertCircle className="h-4 w-4 text-amber-500" />,
};

const statusColors: Record<string, string> = {
    REQUESTED: "bg-slate-100 text-slate-700",
    ASSIGNED: "bg-blue-50 text-blue-700",
    EN_ROUTE: "bg-blue-50 text-blue-700",
    ON_SITE: "bg-amber-50 text-amber-700",
    COMPLETED: "bg-emerald-50 text-emerald-700",
    CANCELED: "bg-rose-50 text-rose-700",
    DRAFT: "bg-slate-100 text-slate-700",
    SENT: "bg-blue-50 text-blue-700",
    PAID: "bg-emerald-50 text-emerald-700",
    OVERDUE: "bg-rose-50 text-rose-700",
    APPROVED: "bg-emerald-50 text-emerald-700",
    DECLINED: "bg-rose-50 text-rose-700",
};

export default function CustomerPortalPage() {
    const params = useParams();
    const token = params.token as string;
    const [data, setData] = useState<PortalData | null>(null);
    const [error, setError] = useState<{ message: string; company: { name: string | null; phone: string | null; email: string | null } | null } | null>(null);
    const [jobDetailId, setJobDetailId] = useState<string | null>(null);
    // Links to a quote carry its id, so the customer lands on the quote and not on an empty job list.
    const search = useSearchParams();
    const linkedQuoteId = search.get("quote");
    const depositParam = search.get("deposit");
    const [depositReturn, setDepositReturn] = useState<DepositReturn | null>(
        depositParam === "success" || depositParam === "cancel" ? depositParam : null,
    );
    const [chosenTab, setTab] = useState<PortalTab | null>(linkedQuoteId ? "estimates" : null);

    // Quote approval flow state
    const [approvingId, setApprovingId] = useState<string | null>(null);
    // What the quote said when the customer opened the signing sheet, sent along so an edit in between can't be signed unseen.
    const [approvingRevision, setApprovingRevision] = useState<string | undefined>();
    const [quoteChangedId, setQuoteChangedId] = useState<string | null>(null);
    const [signerName, setSignerName] = useState("");
    const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    // Self-service sheets
    const [financingId, setFinancingId] = useState<string | null>(null);
    const [rescheduleId, setRescheduleId] = useState<string | null>(null);

    const [changingId, setChangingId] = useState<string | null>(null);
    const [decliningId, setDecliningId] = useState<string | null>(null);
    const [declineReason, setDeclineReason] = useState("");
    const [declineNote, setDeclineNote] = useState("");

    const scrolled = useRef(false);
    const scrollToLinkedQuote = useCallback((el: HTMLDivElement | null) => {
        if (!el || scrolled.current) return;
        scrolled.current = true;
        el.scrollIntoView({ block: "start" });
    }, []);

    const load = useCallback(() => {
        fetch(`${API_BASE}/public/portal/${token}`)
            .then(async r => {
                const body = await r.json().catch(() => null);
                if (!r.ok) {
                    setError({
                        message: r.status === 410 ? "This link has expired." : "This link isn't valid.",
                        company: body?.company ?? null,
                    });
                    return;
                }
                setData(body.data);
            })
            .catch(() => setError({ message: "We couldn't load your portal. Check your connection and try again.", company: null }));
    }, [token]);

    useEffect(() => { load(); }, [load]);

    // The gateway tells us about the payment on its own, usually within seconds of the customer coming back.
    const awaitingDeposit =
        depositReturn === "success" && !!data?.estimates.some(e => e.id === linkedQuoteId && e.deposit?.payable && e.deposit.due > 0);
    useEffect(() => {
        if (!awaitingDeposit) return;
        const timer = setInterval(load, 5000);
        const giveUp = setTimeout(() => setDepositReturn("unconfirmed"), DEPOSIT_WAIT_MS);
        return () => {
            clearInterval(timer);
            clearTimeout(giveUp);
        };
    }, [awaitingDeposit, load]);

    const closeApproval = () => {
        setApprovingId(null);
        setSignerName("");
        setSignatureDataUrl(null);
        setActionError(null);
    };

    const submitApproval = async () => {
        if (!approvingId || !signerName.trim() || !signatureDataUrl) return;
        // The default tab follows the data, and approving creates a job: stay where the confirmation shows.
        setTab("estimates");
        setSubmitting(true);
        setActionError(null);
        try {
            const r = await fetch(`${API_BASE}/public/portal/${token}/estimates/${approvingId}/approve`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ signerName: signerName.trim(), signatureUrl: signatureDataUrl, revision: approvingRevision }),
            });
            if (r.status === 409) {
                closeApproval();
                setQuoteChangedId(approvingId);
                load();
                return;
            }
            if (!r.ok) throw new Error(apiErrorMessage(await r.json().catch(() => null), "Could not approve quote"));
            setQuoteChangedId(null);
            closeApproval();
            load();
        } catch (e: any) {
            setActionError(e.message);
        } finally {
            setSubmitting(false);
        }
    };

    const closeDecline = () => {
        setDecliningId(null);
        setDeclineReason("");
        setDeclineNote("");
        setActionError(null);
    };

    const submitDecline = async () => {
        if (!decliningId) return;
        setSubmitting(true);
        setActionError(null);
        try {
            const r = await fetch(`${API_BASE}/public/portal/${token}/estimates/${decliningId}/decline`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason: declineReason || undefined, note: declineNote.trim() || undefined }),
            });
            if (!r.ok) throw new Error(apiErrorMessage(await r.json().catch(() => null), "Could not decline quote"));
            closeDecline();
            load();
        } catch (e: any) {
            setActionError(e.message);
        } finally {
            setSubmitting(false);
        }
    };

    if (error) return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
            <div className="w-full max-w-sm text-center py-8">
                <XCircle className="h-12 w-12 mx-auto text-rose-400 mb-4" />
                <h1 className="text-xl font-semibold mb-2">Portal unavailable</h1>
                <p className="text-muted-foreground">{error.message}</p>
                <p className="mt-2 text-sm text-slate-700">
                    {error.company?.name ? `Please contact ${error.company.name} and ask for a new link.` : "Please contact the company that sent you this link and ask for a new one."}
                </p>
                {(error.company?.phone || error.company?.email) && (
                    <div className="mt-5 space-y-2">
                        {error.company.phone && (
                            <a href={telHref(error.company.phone)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white hover:bg-slate-800">
                                <Phone className="h-4 w-4" /> Call {error.company.phone}
                            </a>
                        )}
                        {error.company.email && (
                            <a href={`mailto:${error.company.email}?subject=${encodeURIComponent("Please send me a new portal link")}`} className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 py-3 text-sm font-medium text-slate-900 hover:bg-slate-50">
                                <Mail className="h-4 w-4" /> Email {error.company.email}
                            </a>
                        )}
                    </div>
                )}
            </div>
        </div>
    );

    if (!data) return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
            <div className="animate-pulse text-muted-foreground">Loading...</div>
        </div>
    );

    const tab: PortalTab =
        chosenTab ?? (data.jobs.length ? "jobs" : data.estimates.length ? "estimates" : data.invoices.length ? "invoices" : "jobs");
    const companyName = data.company?.name ?? null;
    const companyPhone = data.company?.phone ?? null;
    const companyLogo = data.company?.logoDataUrl ?? null;
    const outstanding = data.invoices.filter(i => i.status !== "PAID").reduce((sum, i) => sum + Number(i.balance), 0);
    const approvingEstimate = approvingId ? data.estimates.find(e => e.id === approvingId) : undefined;
    const jobDetail = jobDetailId ? data.jobs.find(j => j.id === jobDetailId) : undefined;
    const changingEstimate = changingId ? data.estimates.find(e => e.id === changingId) : undefined;
    const financingEstimate = financingId ? data.estimates.find(e => e.id === financingId) : undefined;
    const rescheduleJob = rescheduleId ? data.jobs.find(j => j.id === rescheduleId) : undefined;

    return (
        <div className="min-h-screen bg-slate-50">
            <header className="bg-white border-b border-border">
                <div className="max-w-4xl mx-auto px-4 py-6">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                            {companyLogo && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={companyLogo} alt={companyName ? `${companyName} logo` : "Company logo"} className="h-10 max-w-[120px] object-contain" />
                            )}
                            <p className="min-w-0 text-xs text-muted-foreground uppercase tracking-wider">{companyName ? `${companyName} · Customer Portal` : "Customer Portal"}</p>
                        </div>
                        {companyPhone && (
                            <a href={telHref(companyPhone)} className="text-xs font-medium text-emerald-700 hover:underline">{companyPhone}</a>
                        )}
                    </div>
                    <h1 className="text-2xl font-semibold mt-1">Welcome, {data.customer.name}</h1>
                </div>
            </header>

            <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
                <div className="grid gap-4 md:grid-cols-3">
                    <div className="bg-white rounded-xl border border-border p-5">
                        <div className="flex items-center gap-3"><Briefcase className="h-5 w-5 text-blue-600" /><div>
                            <p className="text-2xl font-semibold">{data.jobs.length}</p>
                            <p className="text-xs text-muted-foreground">Jobs</p>
                        </div></div>
                    </div>
                    <div className="bg-white rounded-xl border border-border p-5">
                        <div className="flex items-center gap-3"><FileText className="h-5 w-5 text-emerald-600" /><div>
                            <p className="text-2xl font-semibold">{data.invoices.length}</p>
                            <p className="text-xs text-muted-foreground">Invoices</p>
                        </div></div>
                    </div>
                    <div className="bg-white rounded-xl border border-border p-5">
                        <div className="flex items-center gap-3"><CreditCard className="h-5 w-5 text-amber-600" /><div>
                            <p className="text-2xl font-semibold">
                                {rand(outstanding)}
                            </p>
                            <p className="text-xs text-muted-foreground">Outstanding</p>
                        </div></div>
                    </div>
                </div>

                <div className="flex gap-1 border-b border-border">
                    {(["jobs", "invoices", "estimates"] as const).map(t => (
                        <button key={t} onClick={() => setTab(t)}
                            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition ${tab === t ? "border-slate-900 text-slate-900" : "border-transparent text-muted-foreground"}`}>
                            {TAB_LABELS[t]}
                        </button>
                    ))}
                </div>

                {tab === "jobs" && (
                    <div className="space-y-3">
                        {data.jobs.map(j => (
                            <div key={j.id} className="bg-white rounded-xl border border-border p-5">
                                <div className="flex justify-between items-start gap-3">
                                    <div className="min-w-0">
                                        <p className="font-medium break-words">{j.title}</p>
                                        <p className="text-sm text-muted-foreground mt-0.5">{j.property.addressLine1}, {j.property.city}</p>
                                        {j.tech?.firstName && <p className="text-xs text-muted-foreground mt-1">Technician: {j.tech.firstName}</p>}
                                    </div>
                                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[j.status] || ""}`}>
                                        {statusIcon[j.status]}{STATUS_TEXT[j.status] ?? j.status.replace("_", " ")}
                                    </span>
                                </div>
                                {j.scheduledStart && (
                                    <p className="text-sm text-slate-700 mt-3 flex items-center gap-1.5">
                                        <CalendarClock className="h-4 w-4 text-slate-400" />
                                        {formatWindow(j.scheduledStart, j.scheduledEnd ?? null)}
                                    </p>
                                )}
                                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                                    <button
                                        onClick={() => setJobDetailId(j.id)}
                                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
                                    >
                                        View details <ChevronRight className="h-4 w-4" />
                                    </button>
                                    {j.canReschedule && (
                                        <button
                                            onClick={() => setRescheduleId(j.id)}
                                            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
                                        >
                                            <CalendarClock className="h-4 w-4" /> Reschedule
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                        {data.jobs.length === 0 && <p className="text-center py-12 text-sm text-muted-foreground">No jobs found</p>}
                    </div>
                )}

                {tab === "invoices" && (
                    <div className="space-y-3">
                        {data.invoices.map(inv => {
                            const overdue = inv.status !== "PAID" && !!inv.dueDate && new Date(inv.dueDate).getTime() < Date.now();
                            return (
                                <div key={inv.id} className="bg-white rounded-xl border border-border p-5 flex flex-wrap justify-between items-start gap-x-4 gap-y-3">
                                    <div className="min-w-0">
                                        <p className="font-medium">{inv.invoiceNumber || inv.id.slice(0, 8)}</p>
                                        <p className="text-sm text-muted-foreground">Total: {rand(Number(inv.total))}</p>
                                        {inv.status !== "PAID" && <p className="text-sm font-medium text-slate-900">Balance due: {rand(Number(inv.balance))}</p>}
                                        {inv.dueDate && <p className={`text-xs ${overdue ? "font-medium text-rose-700" : "text-muted-foreground"}`}>{overdue ? "Overdue since" : "Due"}: {formatDate(inv.dueDate)}</p>}
                                    </div>
                                    <div className="text-right">
                                        <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[overdue ? "OVERDUE" : inv.status] || ""}`}>{overdue ? "OVERDUE" : inv.status}</span>
                                        {inv.publicToken && (
                                            <a href={`/pay/${inv.publicToken}`} className="mt-2 flex min-h-11 items-center justify-end text-sm font-medium text-blue-600 hover:underline">
                                                {inv.status === "PAID" ? "View invoice" : "Pay now"}
                                            </a>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                        {data.invoices.length === 0 && <p className="text-center py-12 text-sm text-muted-foreground">No invoices found</p>}
                    </div>
                )}

                {tab === "estimates" && (
                    <div className="space-y-3">
                        {data.estimates.map(est => (
                            <div
                                key={est.id}
                                ref={est.id === linkedQuoteId ? scrollToLinkedQuote : undefined}
                                className="scroll-mt-4 bg-white rounded-xl border border-border p-5"
                            >
                                <div className="flex justify-between items-start gap-3">
                                    <div className="min-w-0">
                                        <p className="font-medium">Quote {quoteRef(est)}</p>
                                        <p className="text-xs text-muted-foreground">Sent {formatDate(est.createdAt)}</p>
                                    </div>
                                    <span className={`inline-flex shrink-0 px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[est.status] || ""}`}>{est.status}</span>
                                </div>

                                {est.id === quoteChangedId && est.status === "SENT" && (
                                    <p role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                                        This quote changed while you were signing, so nothing was approved. Please check it again below, then approve.
                                    </p>
                                )}

                                {est.items.length > 0 && (
                                    <div className="mt-3 border-t border-border pt-1">
                                        <QuoteLines items={est.items} />
                                    </div>
                                )}

                                {est.subtotal == null ? (
                                    <div className="mt-2 border-t border-border pt-3 text-sm">
                                        <div className="flex items-center justify-between gap-4 font-medium text-slate-900">
                                            <span>Total</span>
                                            <span className="tabular-nums">{rand(Number(est.total))}</span>
                                        </div>
                                        <p className="text-[11px] text-muted-foreground">VAT not itemised</p>
                                    </div>
                                ) : (
                                    <div className="mt-2 space-y-0.5 border-t border-border pt-3 text-sm">
                                        <div className="flex items-center justify-between gap-4 text-muted-foreground">
                                            <span>Subtotal (excl. VAT)</span>
                                            <span className="tabular-nums">{rand(grossSubtotal(est))}</span>
                                        </div>
                                        {Number(est.discountAmount ?? 0) > 0 && (
                                            <div className="flex items-center justify-between gap-4 text-muted-foreground">
                                                <span className="min-w-0 break-words">{discountText(est)}</span>
                                                <span className="shrink-0 tabular-nums">-{rand(Number(est.discountAmount))}</span>
                                            </div>
                                        )}
                                        {Number(est.taxRate ?? 0) > 0 && (
                                            <div className="flex items-center justify-between gap-4 text-muted-foreground">
                                                <span>{est.taxLabel ?? "VAT"} @ {Number(est.taxRate)}%</span>
                                                <span className="tabular-nums">{rand(Number(est.tax ?? 0))}</span>
                                            </div>
                                        )}
                                        <div className="flex items-center justify-between gap-4 text-base font-semibold text-slate-900">
                                            <span>Total{Number(est.taxRate ?? 0) > 0 ? " (incl. VAT)" : ""}</span>
                                            <span className="tabular-nums">{rand(Number(est.total))}</span>
                                        </div>
                                    </div>
                                )}
                                {est.status === "SENT" && !!est.deposit?.amount && (
                                    <div className="mt-1 flex items-center justify-between gap-4 text-sm text-slate-900">
                                        <span>Deposit due once you approve{est.deposit.percent != null ? ` (${est.deposit.percent}%)` : ""}</span>
                                        <span className="shrink-0 font-medium tabular-nums">{rand(est.deposit.amount)}</span>
                                    </div>
                                )}

                                {est.options.length > 0 && (
                                    <div className="mt-4">
                                        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Options we priced{Number(est.discountAmount ?? 0) > 0 ? " (before the discount)" : ""}</p>
                                        <ul className="mt-2 space-y-2">
                                            {est.options.map(o => (
                                                <li key={o.id} className={`rounded-lg border px-3 py-2.5 ${o.accepted ? "border-emerald-300 bg-emerald-50/50" : "border-border"}`}>
                                                    <div className="flex items-start justify-between gap-3">
                                                        <div className="min-w-0">
                                                            <p className="text-sm font-medium break-words">{o.name}{o.accepted && <span className="ml-2 text-xs font-normal text-emerald-700">Included in this quote</span>}</p>
                                                            {o.description && <p className="text-xs text-muted-foreground break-words">{o.description}</p>}
                                                        </div>
                                                        <span className="shrink-0 text-sm font-medium tabular-nums">{rand(Number(o.total))}</span>
                                                    </div>
                                                    {o.items.length > 0 && <QuoteLines items={o.items} />}
                                                </li>
                                            ))}
                                        </ul>
                                        {est.status === "SENT" && <p className="mt-2 text-xs text-muted-foreground">To choose a different option, contact us before approving.</p>}
                                    </div>
                                )}

                                {est.status === "SENT" && !!est.financingOffers?.length && (
                                    <p className="mt-3 text-sm font-medium text-emerald-700">or from {rand(lowestMonthly(est.financingOffers))}/month</p>
                                )}
                                {est.validUntil && <p className="mt-2 text-xs text-muted-foreground">Valid until: {formatDate(est.validUntil)}</p>}
                                <a
                                    href={`${API_BASE}/public/portal/${token}/estimates/${est.id}/pdf`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline"
                                >
                                    <Download className="h-4 w-4" /> Download PDF
                                </a>
                                {est.status === "SENT" && est.changesRequestedAt && (
                                    <div role="status" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                                        <p className="font-medium">You asked for a change on {formatDate(est.changesRequestedAt)}</p>
                                        <p className="mt-0.5 whitespace-pre-wrap break-words">“{est.changeRequestNote}”</p>
                                        <p className="mt-1 text-xs">{companyName ?? "The team"} will send you an updated quote.</p>
                                    </div>
                                )}
                                {est.status === "SENT" && (
                                    <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-border">
                                        <button
                                            onClick={() => { setApprovingId(est.id); setApprovingRevision(est.revision); setSignerName(data.customer.name); }}
                                            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700 transition"
                                        >
                                            <CheckCircle2 className="h-4 w-4" /> Approve quote
                                        </button>
                                        <button
                                            onClick={() => setDecliningId(est.id)}
                                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 transition"
                                        >
                                            <XCircle className="h-4 w-4" /> Decline
                                        </button>
                                        <button
                                            onClick={() => setChangingId(est.id)}
                                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-slate-900 hover:bg-slate-50 transition"
                                        >
                                            <MessageSquare className="h-4 w-4" /> {est.changesRequestedAt ? "Change your request" : "Request a change"}
                                        </button>
                                    </div>
                                )}
                                {est.financingApplication ? (
                                    <div className="mt-3"><FinancingStatusNote application={est.financingApplication} companyName={companyName} /></div>
                                ) : est.status === "SENT" && !!est.financingOffers?.length && (
                                    <button
                                        onClick={() => setFinancingId(est.id)}
                                        className="mt-2 w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100 transition"
                                    >
                                        <Wallet className="h-4 w-4" /> Pay monthly
                                    </button>
                                )}
                                {est.status === "APPROVED" && (
                                    <p className="mt-3 text-xs text-emerald-700 flex items-center gap-1.5">
                                        <CheckCircle2 className="h-3.5 w-3.5" /> You approved this quote. {est.deposit?.payable && est.deposit.due > 0 && !(awaitingDeposit && est.id === linkedQuoteId) ? "Pay the deposit below to confirm the work." : "The team will be in touch."}
                                    </p>
                                )}
                                {est.deposit && est.status !== "SENT" && (
                                    <DepositPanel
                                        token={token}
                                        estimateId={est.id}
                                        deposit={est.deposit}
                                        returned={est.id === linkedQuoteId ? depositReturn : null}
                                    />
                                )}
                            </div>
                        ))}
                        {data.estimates.length === 0 && <p className="text-center py-12 text-sm text-muted-foreground">No quotes to show right now. If you were sent one, it may be getting updated: we will send you the new version.</p>}
                    </div>
                )}
            </div>

            {changingEstimate && (
                <RequestChangeSheet
                    token={token}
                    quote={changingEstimate}
                    onClose={() => setChangingId(null)}
                    onDone={() => { setTab("estimates"); setChangingId(null); load(); }}
                />
            )}

            {financingEstimate && (
                <FinancingSheet
                    token={token}
                    estimateId={financingEstimate.id}
                    total={Number(financingEstimate.total)}
                    offers={financingEstimate.financingOffers ?? []}
                    companyPhone={companyPhone}
                    onClose={() => setFinancingId(null)}
                    onDone={() => { setFinancingId(null); load(); }}
                />
            )}

            {jobDetail && (
                <JobDetailSheet token={token} job={{ id: jobDetail.id, title: jobDetail.title }} onClose={() => setJobDetailId(null)} />
            )}

            {rescheduleJob && (
                <RescheduleSheet
                    token={token}
                    job={{ id: rescheduleJob.id, title: rescheduleJob.title, scheduledStart: rescheduleJob.scheduledStart, scheduledEnd: rescheduleJob.scheduledEnd ?? null }}
                    companyPhone={companyPhone}
                    onClose={() => setRescheduleId(null)}
                    onDone={load}
                />
            )}

            {approvingId && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4" onClick={closeApproval}>
                    <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 space-y-4" onClick={e => e.stopPropagation()}>
                        <div>
                            <h2 className="text-lg font-semibold">Approve quote</h2>
                            {approvingEstimate && (
                                <p className="text-sm font-medium mt-1">Quote {quoteRef(approvingEstimate)} · {rand(Number(approvingEstimate.total))}</p>
                            )}
                            <p className="text-sm text-muted-foreground mt-1">Sign below to accept this quote. This is your authorisation to proceed with the work.</p>
                            {!!approvingEstimate?.deposit?.due && (
                                <p className="mt-2 text-sm">
                                    A deposit of <span className="font-medium">{rand(approvingEstimate.deposit.due)}</span> is due after you sign. You will see how to pay it next.
                                </p>
                            )}
                        </div>
                        <div className="space-y-2">
                            <label htmlFor="signer-name" className="text-sm font-medium">Your name</label>
                            <input
                                id="signer-name"
                                value={signerName}
                                onChange={e => setSignerName(e.target.value)}
                                placeholder="Full name"
                                className="w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Signature</label>
                            <PortalSignaturePad onChange={setSignatureDataUrl} />
                        </div>
                        {actionError && <p className="text-sm text-rose-600">{actionError}</p>}
                        <div className="flex gap-2 justify-end pt-2">
                            <button onClick={closeApproval} className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium hover:bg-slate-50">Cancel</button>
                            <button
                                onClick={submitApproval}
                                disabled={submitting || !signerName.trim() || !signatureDataUrl}
                                className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {submitting ? "Approving…" : "Approve & sign"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {decliningId && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4" onClick={closeDecline}>
                    <div className="w-full max-w-lg rounded-2xl bg-white p-6 space-y-4" onClick={e => e.stopPropagation()}>
                        <div>
                            <h2 className="text-lg font-semibold">Decline quote</h2>
                            <p className="text-sm text-muted-foreground mt-1">The team will be notified. Telling them why is optional, but it helps.</p>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Reason">
                            {DECLINE_REASONS.map(r => (
                                <button
                                    key={r.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={declineReason === r.value}
                                    onClick={() => setDeclineReason(declineReason === r.value ? "" : r.value)}
                                    className={`rounded-lg border px-3 py-2.5 text-left text-sm transition ${declineReason === r.value ? "border-slate-900 bg-slate-900 text-white" : "border-border hover:bg-slate-50"}`}
                                >
                                    {r.label}
                                </button>
                            ))}
                        </div>
                        <div className="space-y-2">
                            <label htmlFor="decline-note" className="text-sm font-medium">Anything else? <span className="font-normal text-muted-foreground">(optional)</span></label>
                            <textarea
                                id="decline-note"
                                value={declineNote}
                                onChange={e => setDeclineNote(e.target.value)}
                                maxLength={500}
                                rows={3}
                                className="w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                            />
                        </div>
                        {actionError && <p className="text-sm text-rose-600">{actionError}</p>}
                        <div className="flex gap-2 justify-end pt-2">
                            <button onClick={closeDecline} className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium hover:bg-slate-50">Cancel</button>
                            <button
                                onClick={submitDecline}
                                disabled={submitting}
                                className="rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                            >
                                {submitting ? "Declining…" : "Decline quote"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            <MessagingPreferences token={token} companyName={companyName} initial={data.messaging} />
            <LegalLinks className="pb-6 pt-2" />
        </div>
    );
}
