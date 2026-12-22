"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { OFFLINE_KEYS } from "../../../lib/offline-mutations";
import { toast } from "../../ui/use-toast";
import type { PriceBookItem } from "./types";

const LINE_ITEM_ADD_HEAD = OFFLINE_KEYS.lineItemAdd.join("|");
const ASSIGNED_JOBS_KEY = ["technician-assigned-jobs"];

/** Line-item drafting + add/remove mutations. Pricing is set by the office; the
 *  tech only records the item and quantity (unitPrice 0, resolved server-side). */
export function useLineItems(priceBookItems: PriceBookItem[]) {
    const queryClient = useQueryClient();
    const [pbSearch, setPbSearch] = useState("");
    const [newItem, setNewItem] = useState({ name: "", quantity: 1, type: "MATERIAL" as string, priceBookItemId: "" });

    const lineItemMutation = useMutation<unknown, any, { jobId: string; name: string; quantity: number; unitPrice: number; type: string; priceBookItemId?: string }>({
        mutationKey: OFFLINE_KEYS.lineItemAdd,
        onError: () => {
            toast({ title: "Could not add line item", variant: "destructive" });
        },
    });

    const removeLineItemMutation = useMutation<unknown, any, { jobId: string; itemId: string }>({
        mutationKey: OFFLINE_KEYS.lineItemRemove,
    });

    const quantityMutation = useMutation<unknown, any, { jobId: string; itemId: string; quantity: number }>({
        mutationKey: OFFLINE_KEYS.lineItemQty,
        onError: (error: any) => {
            toast({
                title: "Could not change quantity",
                description: error?.response?.data?.message ?? "Please try again.",
                variant: "destructive",
            });
        },
    });

    const filteredPB = priceBookItems.filter(
        (item) => pbSearch && (
            item.name.toLowerCase().includes(pbSearch.toLowerCase()) ||
            (item.sku && item.sku.toLowerCase().includes(pbSearch.toLowerCase()))
        )
    );

    /** One tap adds a price-book item (quantity 1); the quantity is corrected on its row. */
    const addPriceBookItem = (jobId: string, item: PriceBookItem) => {
        lineItemMutation.mutate({
            jobId,
            name: item.name,
            quantity: 1,
            unitPrice: 0,
            type: item.type,
            priceBookItemId: item.id,
        });
        setPbSearch("");
    };

    const setQuantity = (jobId: string, itemId: string, quantity: number) => {
        if (!(quantity > 0) || itemId.startsWith("temp-")) return;
        quantityMutation.mutate({ jobId, itemId, quantity });
    };

    const addLineItem = (jobId: string) => {
        if (!newItem.name) return;
        // Pricing is set by the office. Techs only record the item and
        // quantity; the API resolves the real price from the price book
        // entry (priceBookItemId) or leaves it for the office to price.
        lineItemMutation.mutate({
            jobId,
            name: newItem.name,
            quantity: newItem.quantity,
            unitPrice: 0,
            type: newItem.type,
            priceBookItemId: newItem.priceBookItemId || undefined,
        });
        setNewItem({ name: "", quantity: 1, type: "MATERIAL", priceBookItemId: "" });
        setPbSearch("");
    };

    const removeLineItem = (jobId: string, itemId: string) => {
        // A temp/optimistic item whose add is still queued has no server id yet —
        // sending DELETE for it 404s, and the queued add replays later and
        // resurrects it. Instead, cancel the queued add (remove it from the
        // MutationCache) and drop the optimistic row. The add stores its own
        // optimistic id in variables.tempId, so we match on that.
        if (itemId.startsWith("temp-")) {
            const cache = queryClient.getMutationCache();
            const queuedAdd = cache.getAll().find((m) => {
                const key = m.options?.mutationKey;
                return (
                    Array.isArray(key) &&
                    key.join("|") === LINE_ITEM_ADD_HEAD &&
                    (m.state.variables as any)?.tempId === itemId &&
                    m.state.status !== "success"
                );
            });
            if (queuedAdd) {
                cache.remove(queuedAdd);
                queryClient.setQueriesData({ queryKey: ASSIGNED_JOBS_KEY }, (old: any) => {
                    if (!Array.isArray(old)) return old;
                    return old.map((job) =>
                        job.id === jobId
                            ? { ...job, lineItems: (job.lineItems ?? []).filter((li: any) => li.id !== itemId) }
                            : job
                    );
                });
                return;
            }
        }
        removeLineItemMutation.mutate({ jobId, itemId });
    };

    return { pbSearch, setPbSearch, newItem, setNewItem, filteredPB, addPriceBookItem, addLineItem, removeLineItem, setQuantity };
}
