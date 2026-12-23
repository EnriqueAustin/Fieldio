"use client";

import { useCallback, useSyncExternalStore } from "react";

const KEY = "fieldio.notifyCustomerOnMove";
const listeners = new Set<() => void>();

// Telling the customer is the safe default: a moved visit they don't hear about is the costly mistake.
const read = (): boolean => {
    try {
        return window.localStorage.getItem(KEY) !== "0";
    } catch {
        return true;
    }
};

const subscribe = (onChange: () => void) => {
    listeners.add(onChange);
    return () => {
        listeners.delete(onChange);
    };
};

/** One "tell the customer when the time changes" choice shared by the board, the reassign dialog and bulk moves. */
export function useNotifyCustomerPreference(): [boolean, (value: boolean) => void] {
    const value = useSyncExternalStore(subscribe, read, () => true);
    const set = useCallback((next: boolean) => {
        try {
            window.localStorage.setItem(KEY, next ? "1" : "0");
        } catch {
            /* storage blocked: the choice lasts until reload */
        }
        listeners.forEach((l) => l());
    }, []);
    return [value, set];
}

export const NOTIFY_CUSTOMER_LABEL = "Tell the customer when a visit is booked or moved";
