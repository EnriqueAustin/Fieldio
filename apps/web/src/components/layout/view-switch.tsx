"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { HardHat, Loader2, Monitor } from "lucide-react";
import api from "../../lib/api";
import { unsyncedFieldActions } from "../../app/(app)/providers";
import { useAuthStore } from "../../store/auth";
import { toast } from "../ui/use-toast";

/** Moves an owner who also does jobs between the office and the technician view. */
export function ViewSwitch({ className }: { className: string }) {
    const user = useAuthStore((s) => s.user);
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);
    if (!user?.canSwitchView) return null;

    const inField = user.role === "TECHNICIAN";
    const Icon = busy ? Loader2 : inField ? Monitor : HardHat;

    const switchView = async () => {
        if (navigator.onLine === false) {
            toast({ title: "You need signal to switch views", variant: "destructive" });
            return;
        }
        const waiting = inField ? unsyncedFieldActions(queryClient) : 0;
        if (
            waiting > 0 &&
            !window.confirm(
                `${waiting === 1 ? "1 change hasn't" : `${waiting} changes haven't`} synced yet. They stay on this phone and send when you come back to the field view.\n\nSwitch anyway?`,
            )
        ) {
            return;
        }
        setBusy(true);
        try {
            const res = await api.post("/auth/switch-view", { view: inField ? "office" : "field" });
            const { user: next, accessToken } = res.data.data;
            // Providers reloads the app when the role changes.
            useAuthStore.getState().hydrateSession(next, accessToken);
        } catch (e: any) {
            setBusy(false);
            toast({
                title: "Could not switch views",
                description: e?.response?.data?.message ?? "Check your signal and try again.",
                variant: "destructive",
            });
        }
    };

    return (
        <button type="button" onClick={switchView} disabled={busy} className={className}>
            <Icon className={busy ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            {inField ? "Switch to office view" : "Switch to field view"}
        </button>
    );
}
