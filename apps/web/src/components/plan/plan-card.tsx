"use client";

import { useCompanyPlan } from "../../lib/use-company-plan";
import { formatDate } from "../../lib/utils";
import { PlanContact } from "./plan-contact";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";

export function PlanCard() {
    const { data: plan } = useCompanyPlan();
    if (!plan?.status) return null;

    const state = plan.readOnly
        ? plan.status === "TRIAL" ? "Trial ended, read-only" : "Unpaid, read-only"
        : plan.status === "TRIAL"
          ? plan.trialEndsAt ? `Trial until ${formatDate(plan.trialEndsAt)}` : "Trial"
          : "Active";
    const rows = [
        ["Plan", plan.planName ?? "Not set"],
        ["Status", state],
        ["People", plan.userLimit == null ? `${plan.usersActive} (no limit)` : `${plan.usersActive} of ${plan.userLimit}`],
    ];

    return (
        <Card className="surface-card">
            <CardHeader>
                <CardTitle>Your plan</CardTitle>
                <CardDescription><PlanContact contact={plan.contact} /> to change your plan or add more people.</CardDescription>
            </CardHeader>
            <CardContent>
                <dl className="grid gap-4 text-sm sm:grid-cols-3">
                    {rows.map(([label, value]) => (
                        <div key={label} className="flex justify-between gap-4 sm:block">
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd className="font-medium sm:mt-1">{value}</dd>
                        </div>
                    ))}
                </dl>
            </CardContent>
        </Card>
    );
}
