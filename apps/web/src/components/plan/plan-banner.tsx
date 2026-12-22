"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Lock } from "lucide-react";
import { isAccountPausedError } from "../../lib/network-error";
import { isFieldMutation } from "../../lib/offline-mutations";
import { useCompanyPlan } from "../../lib/use-company-plan";
import { cn, formatDate } from "../../lib/utils";
import { useAuthStore } from "../../store/auth";

const DAY_MS = 86_400_000;
const WARN_DAYS = 5;

/** Sends field work the server refused while the account was read-only, oldest first. */
function useResendHeldWork(readOnly: boolean | undefined, checkedAt: number) {
    const queryClient = useQueryClient();
    useEffect(() => {
        if (readOnly !== false) return;
        for (const mutation of queryClient.getMutationCache().getAll()) {
            if (!isFieldMutation(mutation) || mutation.state.status !== "error") continue;
            if (!isAccountPausedError(mutation.state.failureReason)) continue;
            void mutation.execute(mutation.state.variables).catch(() => undefined);
        }
    }, [queryClient, readOnly, checkedAt]);
}

export function PlanBanner() {
    const isTech = useAuthStore((s) => s.user?.role === "TECHNICIAN");
    const { data: plan, dataUpdatedAt } = useCompanyPlan();
    useResendHeldWork(plan?.readOnly, dataUpdatedAt);

    if (!plan) return null;
    const endsAt = plan.trialEndsAt ? new Date(plan.trialEndsAt) : null;
    const endingSoon = !plan.readOnly && !!endsAt && endsAt.getTime() - Date.now() < WARN_DAYS * DAY_MS;
    if (!plan.readOnly && !endingSoon) return null;

    let message: string;
    if (isTech) {
        message = "Your company's account is read-only. What you record is saved on this phone and sends once the account is active.";
    } else if (plan.readOnly) {
        const why = plan.status === "TRIAL" ? "Your trial has ended" : "Your subscription is unpaid";
        message = `${why}, so this account is read-only. You can still see everything and nothing has been deleted. Contact Fieldio to carry on.`;
    } else {
        message = `Your trial ends on ${formatDate(endsAt!)}. Contact Fieldio to choose a plan. If you don't, you can still see everything but not change it.`;
    }
    const Icon = plan.readOnly ? Lock : CalendarClock;

    return (
        <div
            role="status"
            className={cn(
                "flex items-start gap-2 border-b px-4 py-2.5 text-sm font-medium md:px-6 lg:px-8",
                plan.readOnly ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-800",
            )}
        >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{message}</span>
        </div>
    );
}
