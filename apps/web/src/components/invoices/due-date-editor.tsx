"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { toast } from "@/components/ui/use-toast";

type Props = {
    invoiceId: string;
    dueDate: string | null;
    editable: boolean;
    formatDate: (d: string | null) => string;
};

export function DueDateEditor({ invoiceId, dueDate, editable, formatDate }: Props) {
    const qc = useQueryClient();
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState(dueDate ? dueDate.slice(0, 10) : "");

    const save = useMutation({
        mutationFn: () =>
            api.patch(`/finance/invoices/${invoiceId}/due-date`, { dueDate: `${value}T23:59:00+02:00` }),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ["invoice", invoiceId] });
            qc.invalidateQueries({ queryKey: ["invoices"] });
            setEditing(false);
            toast({ title: "Due date changed" });
        },
        onError: (e: any) =>
            toast({
                title: "Could not change the due date",
                description: e?.response?.data?.message ?? "",
                variant: "destructive",
            }),
    });

    if (!editing) {
        return (
            <span>
                Due {formatDate(dueDate)}
                {editable && (
                    <button type="button" onClick={() => setEditing(true)} className="ml-2 underline hover:text-foreground">
                        Change
                    </button>
                )}
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-2">
            <input
                type="date"
                aria-label="Due date"
                className="rounded border px-2 py-1 text-xs text-foreground"
                value={value}
                onChange={(e) => setValue(e.target.value)}
            />
            <button
                type="button"
                onClick={() => save.mutate()}
                disabled={!value || save.isPending}
                className="font-medium text-foreground underline disabled:opacity-50"
            >
                {save.isPending ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="underline">
                Cancel
            </button>
        </span>
    );
}
