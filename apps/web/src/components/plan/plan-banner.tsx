"use client";

import { CalendarClock, Lock } from "lucide-react";
import { useCompanyPlan } from "../../lib/use-company-plan";
import { PlanContact } from "./plan-contact";
import { cn, formatDate } from "../../lib/utils";
import { useAuthStore } from "../../store/auth";

const DAY_MS = 86_400_000;
const WARN_DAYS = 5;

export function PlanBanner() {
    const isTech = useAuthStore((s) => s.user?.role === "TECHNICIAN");
    const { data: plan } = useCompanyPlan();

    if (!plan) return null;
    const endsAt = plan.trialEndsAt ? new Date(plan.trialEndsAt) : null;
    const endingSoon = !plan.readOnly && !!endsAt && endsAt.getTime() - Date.now() < WARN_DAYS * DAY_MS;
    if (!plan.readOnly && !endingSoon) return null;

    let message: React.ReactNode;
    if (isTech) {
        message = "Your company's account is read-only. What you record is saved on this phone and sends once the account is active.";
    } else if (plan.readOnly) {
        const why = plan.status === "TRIAL" ? "Your trial has ended" : "Your subscription is unpaid";
        message = (
            <>
                {why}, so this account is read-only.{" "}
                <span className="hidden sm:inline">You can still see everything and nothing has been deleted. </span>
                <PlanContact contact={plan.contact} /> to carry on.
            </>
        );
    } else {
        message = (
            <>
                Your trial ends on {formatDate(endsAt!)}. <PlanContact contact={plan.contact} /> to choose a plan.
                <span className="hidden sm:inline"> If you don&apos;t, you can still see everything but not change it.</span>
            </>
        );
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
            <span className="min-w-0 break-words">{message}</span>
        </div>
    );
}
