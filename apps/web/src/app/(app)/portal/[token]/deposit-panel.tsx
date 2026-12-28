"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { API_BASE, apiErrorMessage, rand } from "./portal-shared";

export interface PortalDeposit {
    percent: number | null;
    amount: number;
    paid: number;
    due: number;
    payable: boolean;
    /** Held for work that was called off. */
    toRefund: number;
    paymentOptions: {
        card: boolean;
        payFast: boolean;
        eft: {
            bankName: string | null;
            accountName: string | null;
            accountNumber: string | null;
            branchCode: string | null;
            accountType: string | null;
            reference: string;
            instructions: string | null;
        } | null;
    } | null;
}

export type DepositReturn = "success" | "cancel" | "unconfirmed";

/** The deposit on a signed quote: what is due and how to pay it. */
export function DepositPanel({ token, estimateId, deposit, returned }: {
    token: string;
    estimateId: string;
    deposit: PortalDeposit;
    /** Set when the customer has come back from the payment page; "unconfirmed" when no confirmation followed. */
    returned: DepositReturn | null;
}) {
    const [opening, setOpening] = useState<"payfast" | "card" | null>(null);
    const [error, setError] = useState<string | null>(null);

    const pay = async (gateway: "payfast" | "card") => {
        setOpening(gateway);
        setError(null);
        try {
            const r = await fetch(`${API_BASE}/public/portal/${token}/estimates/${estimateId}/deposit/${gateway}`, { method: "POST" });
            const body = await r.json().catch(() => null);
            if (!r.ok || !body?.data?.session?.url) throw new Error(apiErrorMessage(body, "Could not open the payment page"));
            window.location.href = body.data.session.url;
        } catch (e) {
            setError((e as Error).message);
            setOpening(null);
        }
    };

    if (deposit.toRefund > 0) {
        return (
            <p className="mt-3 text-sm">
                We received your deposit of {rand(deposit.paid)}. The work is not going ahead, so we will be in touch about your refund.
            </p>
        );
    }
    if (!deposit.payable || deposit.due <= 0) {
        return deposit.paid > 0 ? (
            <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" /> We received your deposit of {rand(deposit.paid)}. It comes off your final invoice.
            </p>
        ) : null;
    }

    const options = deposit.paymentOptions;
    const eft = options?.eft;
    const rows = eft
        ? ([
              ["Bank", eft.bankName],
              ["Account name", eft.accountName],
              ["Account number", eft.accountNumber],
              ["Branch code", eft.branchCode],
              ["Account type", eft.accountType],
              ["Reference", eft.reference],
          ] as const).filter(([, value]) => value)
        : [];

    return (
        <section aria-label="Deposit" className="mt-4 rounded-xl border border-border p-4">
            <div className="flex items-baseline justify-between gap-4">
                <h3 className="font-medium">Deposit due</h3>
                <p className="text-xl font-semibold tabular-nums">{rand(deposit.due)}</p>
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">
                {deposit.paid > 0 ? `We received ${rand(deposit.paid)} so far. ` : ""}It comes off your final invoice.
            </p>

            {returned === "success" && (
                <p role="status" className="mt-3 rounded-lg border border-border bg-slate-50 px-3 py-2.5 text-sm">
                    Thank you. We are waiting for the payment to be confirmed, so please don&apos;t pay again. This page updates by itself.
                </p>
            )}
            {returned === "unconfirmed" && (
                <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                    We have not had confirmation of your payment. If the money left your account, contact us before you pay again.
                </p>
            )}
            {returned === "cancel" && (
                <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                    The payment was cancelled, so nothing was paid.
                </p>
            )}
            {error && <p role="alert" className="mt-3 text-sm text-rose-600">{error}</p>}

            {returned !== "success" && (options?.payFast || options?.card) && (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    {options.payFast && (
                        <button
                            onClick={() => pay("payfast")}
                            disabled={!!opening}
                            className="min-h-11 flex-1 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-60"
                        >
                            {opening === "payfast" ? "Opening PayFast…" : "Pay with PayFast"}
                        </button>
                    )}
                    {options.card && (
                        <button
                            onClick={() => pay("card")}
                            disabled={!!opening}
                            className="min-h-11 flex-1 rounded-lg border border-border px-4 text-sm font-medium text-slate-900 transition hover:bg-slate-50 disabled:opacity-60"
                        >
                            {opening === "card" ? "Opening…" : "Pay by card"}
                        </button>
                    )}
                </div>
            )}

            {returned !== "success" && eft && (
                <div className="mt-4 border-t border-border pt-3">
                    <p className="text-sm font-medium">{options?.payFast || options?.card ? "Or pay by EFT" : "Pay by EFT"}</p>
                    <dl className="mt-2 space-y-1.5 text-sm">
                        {rows.map(([label, value]) => (
                            <div key={label} className="flex justify-between gap-4">
                                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                                <dd className={`min-w-0 break-words text-right ${label === "Reference" ? "font-semibold" : ""}`}>{value}</dd>
                            </div>
                        ))}
                    </dl>
                    <p className="mt-2 text-xs text-muted-foreground">
                        {eft.instructions ?? "Use the reference above so we can match your payment."} An EFT shows here once we have recorded it.
                    </p>
                </div>
            )}

            {!eft && !options?.payFast && !options?.card && (
                <p className="mt-3 text-sm">Please contact us to arrange payment.</p>
            )}
        </section>
    );
}
