"use client";

import { useState } from "react";
import api from "@/lib/api";
import { apiMessage, formatZAR } from "@/lib/utils";
import { afterDiscount, discountOn, draftError, fromDraft, linesSubtotal, NO_DISCOUNT, termsText, toDraft, type DiscountTerms } from "@/lib/discount";
import { Button } from "@/components/ui/button";
import { DiscountFields } from "@/components/finance/discount-fields";
import { toast } from "@/components/ui/use-toast";

interface Props {
    jobId: string;
    lines: { total: string }[];
    discount: DiscountTerms | null | undefined;
    /** False once the invoice has gone out, or for roles that can't change prices. */
    editable: boolean;
    onChanged: () => void;
}

export function JobDiscount({ jobId, lines, discount, editable, onChanged }: Props) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(NO_DISCOUNT);
    const [saving, setSaving] = useState(false);
    const subtotal = linesSubtotal(lines.map((l) => l.total));

    const save = async (terms: ReturnType<typeof fromDraft>) => {
        setSaving(true);
        try {
            await api.put(`/jobs/${jobId}/discount`, { discount: terms });
            setEditing(false);
            onChanged();
        } catch (err) {
            toast({ title: "Discount not saved", description: apiMessage(err, "Please try again."), variant: "destructive" });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="mt-2 space-y-2 border-t border-border/60 p-3 pt-4 text-sm">
            <div className="flex justify-between gap-4 font-semibold">
                <span>Subtotal (excl. VAT)</span>
                <span className="tabular-nums">{formatZAR(subtotal)}</span>
            </div>
            {discount && (
                <>
                    <div className="flex justify-between gap-4">
                        <span className="min-w-0 break-words text-muted-foreground">{termsText(discount)}</span>
                        <span className="shrink-0 tabular-nums">-{formatZAR(discountOn(subtotal, discount))}</span>
                    </div>
                    <div className="flex justify-between gap-4 font-semibold">
                        <span>After discount (excl. VAT)</span>
                        <span className="tabular-nums">{formatZAR(afterDiscount(subtotal, discount))}</span>
                    </div>
                </>
            )}
            {editable && !editing && (
                <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-10"
                        onClick={() => {
                            setDraft(toDraft(discount));
                            setEditing(true);
                        }}
                    >
                        {discount ? "Change discount" : "Add discount"}
                    </Button>
                    {discount && (
                        <Button type="button" size="sm" variant="ghost" className="h-10" disabled={saving} onClick={() => save(null)}>
                            Remove discount
                        </Button>
                    )}
                </div>
            )}
            {editable && editing && (
                <form
                    className="space-y-3 pt-1"
                    onSubmit={(e) => {
                        e.preventDefault();
                        void save(fromDraft(draft));
                    }}
                >
                    <DiscountFields idPrefix="job" draft={draft} onChange={setDraft} subtotal={subtotal} />
                    <div className="flex gap-2">
                        <Button type="submit" size="sm" className="h-10" disabled={saving || !!draftError(draft, subtotal) || (!discount && !fromDraft(draft))}>
                            {saving ? "Saving…" : "Save discount"}
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="h-10" disabled={saving} onClick={() => setEditing(false)}>
                            Cancel
                        </Button>
                    </div>
                </form>
            )}
        </div>
    );
}
