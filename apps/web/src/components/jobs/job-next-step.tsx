"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, CheckCircle2, CopyPlus, CreditCard, FileText, Loader2, Mail, MessageCircle, Phone, Wrench } from "lucide-react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { cn, formatZAR } from "@/lib/utils";

interface NextStepJob {
    id: string;
    status: string;
    techId?: string | null;
    vanId?: string | null;
    scheduledStart?: string | null;
    customer: { name: string; phone?: string | null; email?: string | null };
    invoice: { id: string; status: string; balance?: string; total: string } | null;
    techName?: string | null;
}

/** wa.me needs digits with the country code; SA numbers are stored local. */
function whatsappHref(phone?: string | null) {
    if (!phone) return null;
    let d = phone.replace(/\D/g, "");
    if (!d) return null;
    if (d.startsWith("00")) d = d.slice(2);
    else if (d.startsWith("0")) d = `27${d.slice(1)}`;
    return `https://wa.me/${d}`;
}

const zar = (v: string | number | undefined) => formatZAR(v);

/**
 * The one thing the office should do next on this job, plus one-tap customer
 * contact and a follow-up job: assign it, invoice it, chase payment, or done.
 */
export function JobNextStep({
    job,
    onCreateInvoice,
    canBill,
}: {
    job: NextStepJob;
    onCreateInvoice: () => Promise<void> | void;
    canBill: boolean;
}) {
    const router = useRouter();
    const [busy, setBusy] = useState<null | "invoice" | "link" | "followup">(null);

    const run = async (kind: "invoice" | "link" | "followup", fn: () => Promise<void> | void) => {
        setBusy(kind);
        try {
            await fn();
        } finally {
            setBusy(null);
        }
    };

    const copyPayLink = () =>
        run("link", async () => {
            try {
                const res = await api.get(`/payments/invoices/${job.invoice!.id}/pay-link`);
                await navigator.clipboard.writeText(res.data.data.url);
                toast({ title: "Pay link copied", description: "Paste it into WhatsApp or SMS for the customer." });
            } catch (e: any) {
                toast({ title: e?.response?.data?.message ?? "Could not get the pay link", variant: "destructive" });
            }
        });

    const followUp = () =>
        run("followup", async () => {
            try {
                const res = await api.post(`/jobs/${job.id}/follow-up`, {});
                toast({ title: "Follow-up job created", description: "It's unscheduled. Assign it when you're ready." });
                router.push(`/jobs/${res.data.data.job.id}`);
            } catch (e: any) {
                toast({ title: e?.response?.data?.message ?? "Could not create the follow-up", variant: "destructive" });
            }
        });

    const inv = job.invoice && job.invoice.status !== "VOID" ? job.invoice : null;
    const unassigned = !job.techId && !job.vanId;

    let tone: "amber" | "blue" | "emerald" | "slate" | "rose" = "slate";
    let icon = <Wrench className="h-4 w-4" />;
    let text = "";
    let action: React.ReactNode = null;

    if (job.status === "CANCELED") {
        tone = "rose";
        text = "Canceled.";
    } else if (job.status !== "COMPLETED") {
        if (unassigned || !job.scheduledStart) {
            tone = "amber";
            icon = <CalendarPlus className="h-4 w-4" />;
            text = unassigned ? "Not assigned yet. Put it on someone's day." : "No time booked yet.";
            action = (
                <Button asChild size="sm">
                    <Link href="/schedule">Open schedule</Link>
                </Button>
            );
        } else {
            tone = "blue";
            text =
                job.status === "ASSIGNED"
                    ? `Booked${job.techName ? ` with ${job.techName}` : ""}. Nothing to do until the visit.`
                    : `In progress${job.techName ? ` with ${job.techName}` : ""}.`;
        }
    } else if (!inv) {
        tone = "amber";
        icon = <FileText className="h-4 w-4" />;
        text = "Done, not invoiced yet.";
        action = canBill ? (
            <Button size="sm" disabled={busy !== null} onClick={() => run("invoice", onCreateInvoice)}>
                {busy === "invoice" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileText className="mr-1.5 h-4 w-4" />}
                Create invoice
            </Button>
        ) : null;
    } else if (inv.status === "PAID") {
        tone = "emerald";
        icon = <CheckCircle2 className="h-4 w-4" />;
        text = `Paid in full (${zar(inv.total)}).`;
    } else if (inv.status === "DRAFT") {
        tone = "amber";
        icon = <FileText className="h-4 w-4" />;
        text =
            Number(inv.total) > 0 && Number(inv.balance ?? inv.total) <= 0
                ? "Paid on site, but the customer has not been sent the invoice yet."
                : "Invoice is still a draft. Check it and send it.";
        action = (
            <Button asChild size="sm">
                <Link href={`/invoices/${inv.id}`}>Open invoice</Link>
            </Button>
        );
    } else {
        tone = inv.status === "OVERDUE" ? "rose" : "blue";
        icon = <CreditCard className="h-4 w-4" />;
        text = `${inv.status === "OVERDUE" ? "Overdue" : "Waiting for payment"}: ${zar(inv.balance ?? inv.total)} outstanding.`;
        action = (
            <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy !== null} onClick={copyPayLink}>
                    {busy === "link" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CreditCard className="mr-1.5 h-4 w-4" />}
                    Copy pay link
                </Button>
                <Button asChild size="sm" variant="outline">
                    <Link href={`/invoices/${inv.id}`}>Invoice</Link>
                </Button>
            </div>
        );
    }

    const toneClass = {
        amber: "border-amber-200 bg-amber-50 text-amber-900",
        blue: "border-blue-200 bg-blue-50 text-blue-900",
        emerald: "border-emerald-200 bg-emerald-50 text-emerald-900",
        slate: "border-slate-200 bg-slate-50 text-slate-800",
        rose: "border-rose-200 bg-rose-50 text-rose-900",
    }[tone];

    const wa = whatsappHref(job.customer.phone);

    return (
        <div className="space-y-3">
            <div className={cn("flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between", toneClass)}>
                <div className="flex items-center gap-2 text-sm font-medium">
                    <span className="text-xs font-semibold uppercase tracking-wide opacity-70">Next step</span>
                    {icon}
                    <span>{text}</span>
                </div>
                {action}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {job.customer.phone && (
                    <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <a href={`tel:${job.customer.phone}`}>
                            <Phone className="h-4 w-4" /> Call
                        </a>
                    </Button>
                )}
                {wa && (
                    <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <a href={wa} target="_blank" rel="noreferrer">
                            <MessageCircle className="h-4 w-4" /> WhatsApp
                        </a>
                    </Button>
                )}
                {job.customer.email && (
                    <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <a href={`mailto:${job.customer.email}`}>
                            <Mail className="h-4 w-4" /> Email
                        </a>
                    </Button>
                )}
                <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={followUp}>
                    {busy === "followup" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CopyPlus className="h-4 w-4" />}
                    Follow-up job
                </Button>
            </div>
        </div>
    );
}
