"use client";

import { useState } from "react";
import { API_BASE, apiErrorMessage } from "./portal-shared";
import { Button } from "../../../../components/ui/button";

export interface PortalMessaging {
    smsStopped: boolean;
    emailStopped: boolean;
}

export function MessagingPreferences({ token, companyName, initial }: {
    token: string; companyName: string | null; initial: PortalMessaging;
}) {
    const [messaging, setMessaging] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const company = companyName ?? "This company";
    const allStopped = messaging.smsStopped && messaging.emailStopped;
    const anyStopped = messaging.smsStopped || messaging.emailStopped;

    const save = async (optOut: boolean) => {
        setSaving(true);
        setError(null);
        try {
            const res = await fetch(`${API_BASE}/public/portal/${token}/messaging`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ optOut }),
            });
            const body = await res.json().catch(() => null);
            if (!res.ok) throw new Error(apiErrorMessage(body, "We couldn't save that. Please try again."));
            setMessaging(body.data.messaging);
        } catch (e) {
            setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "We couldn't save that. Check your connection and try again.");
        } finally {
            setSaving(false);
        }
    };

    const status = allStopped
        ? `${company} will not send you SMS, WhatsApp or email updates.`
        : messaging.smsStopped
          ? "SMS and WhatsApp updates are off. Email updates are still on."
          : messaging.emailStopped
            ? "Email updates are off. SMS and WhatsApp updates are still on."
            : `${company} sends you SMS, WhatsApp and email updates about your jobs, quotes and invoices.`;

    return (
        <section aria-labelledby="messaging-heading" className="mx-auto mt-8 max-w-2xl px-4">
            <div className="space-y-3 rounded-xl border border-border bg-white p-5">
                <h2 id="messaging-heading" className="text-sm font-semibold">Messages from {companyName ?? "us"}</h2>
                <p className="text-sm text-slate-700" aria-live="polite">{status}</p>
                <div className="flex flex-wrap gap-2">
                    {!allStopped && (
                        <Button variant="outline" className="h-11" disabled={saving} onClick={() => save(true)}>
                            Stop SMS and email updates
                        </Button>
                    )}
                    {anyStopped && (
                        <Button variant="outline" className="h-11" disabled={saving} onClick={() => save(false)}>
                            Turn updates back on
                        </Button>
                    )}
                </div>
                {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
                <p className="text-xs text-slate-500">
                    This also stops appointment reminders, quotes and invoices sent by message; you can still see them on this page.
                    Certificates, statements and credit notes may still be emailed to you, and we may phone you about booked work.
                </p>
                <p className="text-xs text-slate-500">
                    {company} uses your details to run your jobs, quotes and invoices. Under the Protection of Personal Information Act
                    (POPIA) you can object to messages, and ask to see, correct or delete your details. See
                    the <a href="/privacy" className="underline underline-offset-2">privacy notice</a>.
                </p>
            </div>
        </section>
    );
}
