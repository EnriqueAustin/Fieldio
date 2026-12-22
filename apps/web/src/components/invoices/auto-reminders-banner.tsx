"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";

type Status = { enabled: boolean; activeRules: number; canToggle: boolean };

export function AutoRemindersBanner() {
    const { data } = useQuery<Status>({
        queryKey: ["dunning-status"],
        queryFn: () => api.get("/dunning/status").then((r) => r.data.data),
        retry: false,
    });
    if (!data) return null;

    if (data.enabled) {
        return (
            <p className="text-sm text-slate-600">
                Automatic reminders are on ({data.activeRules} step{data.activeRules === 1 ? "" : "s"}).{" "}
                <Link href="/dunning" className="underline">
                    Change reminders
                </Link>
            </p>
        );
    }
    return (
        <div className="surface-card border-amber-300 bg-amber-50 p-3 text-sm flex flex-wrap items-center justify-between gap-2">
            <span>
                Automatic reminders are off, so overdue customers are only chased when you click Remind.
                {!data.canToggle && " Ask the account owner to switch them on."}
            </span>
            <Link href="/dunning" className="font-medium underline">
                {data.canToggle ? "Set up automatic reminders" : "See reminder settings"}
            </Link>
        </div>
    );
}
