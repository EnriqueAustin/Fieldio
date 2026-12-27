"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { savedFieldActions } from "../../app/(app)/providers";
import { countPendingPhotos } from "../../lib/offline-db";
import { useAuthStore } from "../../store/auth";

/** In the office view, field work saved on this phone doesn't send until the owner goes back to the field view. */
export function OfficeUnsentBanner() {
    const userId = useAuthStore((s) => (s.user?.canSwitchView && s.user.role !== "TECHNICIAN" ? s.user.id : null));
    const [waiting, setWaiting] = useState(0);

    useEffect(() => {
        if (!userId) return setWaiting(0);
        let current = true;
        void (async () => {
            const saved = await savedFieldActions(userId).catch(() => null);
            const photos = saved === null ? 0 : await countPendingPhotos().catch(() => 0);
            if (current) setWaiting((saved ?? 0) + photos);
        })();
        return () => {
            current = false;
        };
    }, [userId]);

    if (waiting === 0) return null;
    return (
        <div
            role="status"
            className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-800 md:px-6 lg:px-8"
        >
            <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">
                {waiting === 1 ? "1 change from your field work is" : `${waiting} changes from your field work are`} still on this phone.
                Switch to field view to send {waiting === 1 ? "it" : "them"}.
            </span>
        </div>
    );
}
