"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { OFFLINE_KEYS } from "../../../lib/offline-mutations";
import { toast } from "../../ui/use-toast";
import { keptToast, useOnKept, refusedToast } from "./field-send";
import type { PriceBookItem, QuoteDraftItem } from "./types";

/**
 * Field quoting: tech picks price-book items + qty only; the server prices it
 * and sends the customer an approval link. Prices are never shown here.
 */
export function useFieldQuote() {
    const [quoteSearch, setQuoteSearch] = useState("");
    const [quoteItems, setQuoteItems] = useState<QuoteDraftItem[]>([]);

    // Field quote runs through the offline queue (OFFLINE_KEYS.fieldQuote): fired
    // with no signal it is paused, persisted, and replayed on reconnect — same as
    // status/photo/line-item actions. onSuccess only fires when the request
    // actually lands (online now, or after reconnect while still mounted).
    const quoteMutation = useMutation<unknown, any, { jobId: string; items: QuoteDraftItem[] }>({
        mutationKey: OFFLINE_KEYS.fieldQuote,
        onSuccess: () => {
            toast({ title: "Quote sent to customer", description: "They’ll get an approval link by SMS/email." });
            setQuoteItems([]);
            setQuoteSearch("");
        },
        onError: refusedToast("Could not send quote", "Please try again when you have signal."),
    });

    // Saved on the phone counts as sent: a draft left on screen would be sent twice.
    useOnKept(quoteMutation, () => {
        setQuoteItems([]);
        setQuoteSearch("");
        keptToast("Quote");
    });

    const sendQuote = (jobId: string) => {
        if (quoteItems.length > 0) quoteMutation.mutate({ jobId, items: quoteItems });
    };

    const addQuoteItem = (item: PriceBookItem) => {
        setQuoteItems((prev) => {
            const existing = prev.find((q) => q.priceBookItemId === item.id);
            if (existing) {
                return prev.map((q) => q.priceBookItemId === item.id ? { ...q, quantity: q.quantity + 1 } : q);
            }
            return [...prev, { priceBookItemId: item.id, name: item.name, quantity: 1, type: item.type }];
        });
        setQuoteSearch("");
    };

    return { quoteSearch, setQuoteSearch, quoteItems, setQuoteItems, addQuoteItem, quoteMutation, sendQuote };
}
