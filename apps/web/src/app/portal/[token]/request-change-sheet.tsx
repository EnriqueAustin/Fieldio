"use client";

import { useState } from "react";
import { API_BASE, apiErrorMessage, quoteRef } from "./portal-shared";

interface RequestChangeSheetProps {
    token: string;
    quote: { id: string; number?: number | null; changeRequestNote?: string | null };
    onClose: () => void;
    onDone: () => void;
}

export function RequestChangeSheet({ token, quote, onClose, onDone }: RequestChangeSheetProps) {
    const [note, setNote] = useState(quote.changeRequestNote ?? "");
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async () => {
        setSending(true);
        setError(null);
        try {
            const r = await fetch(`${API_BASE}/public/portal/${token}/estimates/${quote.id}/request-changes`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ note: note.trim() }),
            });
            if (!r.ok) throw new Error(apiErrorMessage(await r.json().catch(() => null), "Could not send your request"));
            onDone();
        } catch (e) {
            setError(e instanceof TypeError ? "Could not send your request. Check your connection and try again." : (e as Error).message);
            setSending(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4" onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-labelledby="change-title" className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
                <div>
                    <h2 id="change-title" className="text-lg font-semibold">Request a change to quote {quoteRef(quote)}</h2>
                    <p className="text-sm text-muted-foreground mt-1">The quote stays open, and you&apos;ll get an updated one to approve.</p>
                </div>
                <div className="space-y-2">
                    <label htmlFor="change-note" className="text-sm font-medium">What would you like changed?</label>
                    <textarea
                        id="change-note"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={1000}
                        rows={4}
                        placeholder="For example: please price two plugs instead of three"
                        className="w-full rounded-lg border border-border px-3 py-2.5 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                </div>
                {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
                <div className="flex gap-2 justify-end pt-2">
                    <button onClick={onClose} className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium hover:bg-slate-50">Cancel</button>
                    <button
                        onClick={submit}
                        disabled={sending || note.trim().length < 3}
                        className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {sending ? "Sending…" : "Send request"}
                    </button>
                </div>
            </div>
        </div>
    );
}
