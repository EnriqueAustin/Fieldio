"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useNavPending } from "../../store/nav-pending";

/** Thin top bar shown from a nav click until the new page renders. */
export function NavProgress() {
    const pathname = usePathname();
    const pendingHref = useNavPending((s) => s.pendingHref);
    const setPending = useNavPending((s) => s.setPending);

    // The new route has rendered (or the user went somewhere else): clear.
    useEffect(() => {
        setPending(null);
    }, [pathname, setPending]);

    // Never leave the bar stuck if a navigation is abandoned or fails.
    useEffect(() => {
        if (!pendingHref) return;
        const t = setTimeout(() => setPending(null), 15_000);
        return () => clearTimeout(t);
    }, [pendingHref, setPending]);

    if (!pendingHref) return null;
    return (
        <div className="fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-blue-500/20" role="progressbar" aria-label="Loading page">
            <div className="nav-progress-bar h-full w-1/3 bg-blue-500" />
        </div>
    );
}
