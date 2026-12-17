"use client";

import type { MouseEvent } from "react";
import { create } from "zustand";

/**
 * The tab the user just clicked, until its page arrives. Next.js keeps showing
 * the old page while it fetches the new route, so without this a click looks
 * like it did nothing. The nav highlights the clicked tab straight away and a
 * progress bar runs until the pathname changes.
 */
interface NavPendingState {
    pendingHref: string | null;
    setPending: (href: string | null) => void;
}

export const useNavPending = create<NavPendingState>((set) => ({
    pendingHref: null,
    setPending: (href) => set({ pendingHref: href }),
}));

/** onClick for a nav <Link>: marks the route pending unless the click opens a
 *  new tab/window or targets the page already shown. */
export function markNavPending(e: MouseEvent<HTMLAnchorElement>, href: string, pathname: string) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (href === pathname) return;
    useNavPending.getState().setPending(href);
}
