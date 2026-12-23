"use client";

import type { CompanyPlan } from "../../lib/use-company-plan";

const LINK = "font-semibold underline underline-offset-2";

/** "Email x or call y", tappable. Falls back to plain words when no contact is set up. */
export function PlanContact({ contact }: { contact: CompanyPlan["contact"] }) {
    const { email, phone } = contact ?? {};
    if (!email && !phone) return <>Contact Fieldio</>;
    return (
        <>
            {email && (
                <>
                    Email{" "}
                    <a className={LINK} href={`mailto:${email}?subject=${encodeURIComponent("Our Fieldio plan")}`}>
                        {email}
                    </a>
                </>
            )}
            {email && phone && " or call "}
            {!email && "Call "}
            {phone && (
                <a className={LINK} href={`tel:${phone.replace(/[^+\d]/g, "")}`}>
                    {phone}
                </a>
            )}
        </>
    );
}
