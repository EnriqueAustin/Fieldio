"use client";

import { Check, MessageCircle, Navigation, Phone } from "lucide-react";
import { googleMapsLink, wazeLink } from "../../../lib/maps-link";
import { getAddress, type TechnicianJob } from "./types";

/**
 * Shared building blocks for the phone-first field console: the status
 * progress stepper and the Navigate / Waze / Call / Message action row that
 * sit at the top of the up-next card and the job screen (the pattern techs
 * know from Jobber, ServiceM8 and Tradify).
 */

/** WhatsApp chat link for a customer number. SA numbers are stored local
 *  ("082 123 4567") or international ("+27 82…"); wa.me needs digits only
 *  with the country code, so a leading 0 becomes 27. */
export function whatsappLink(phone: string | null | undefined): string | null {
    if (!phone) return null;
    let digits = phone.replace(/\D/g, "");
    if (!digits) return null;
    if (digits.startsWith("00")) digits = digits.slice(2);
    else if (digits.startsWith("0")) digits = `27${digits.slice(1)}`;
    return `https://wa.me/${digits}`;
}

/** Left-edge colour rail for a job's status, used by list cards. */
export const STATUS_RAIL: Record<TechnicianJob["status"], string> = {
    REQUESTED: "bg-slate-300",
    ASSIGNED: "bg-blue-500",
    EN_ROUTE: "bg-violet-500",
    ON_SITE: "bg-amber-500",
    PAUSED: "bg-orange-500",
    COMPLETED: "bg-emerald-500",
    CANCELED: "bg-rose-400",
};

const STEPS = ["Assigned", "On the way", "On site", "Done"] as const;

function stepIndex(status: TechnicianJob["status"]): number {
    switch (status) {
        case "EN_ROUTE":
            return 1;
        case "ON_SITE":
        case "PAUSED":
            return 2;
        case "COMPLETED":
            return 3;
        default:
            return 0;
    }
}

/** Four-step progress bar: Assigned → On the way → On site → Done. A paused
 *  job sits on "On site" in orange with the label "Paused". */
export function StatusStepper({ status }: { status: TechnicianJob["status"] }) {
    if (status === "CANCELED") {
        return <div className="text-xs font-semibold text-rose-600">Canceled</div>;
    }
    const current = stepIndex(status);
    const paused = status === "PAUSED";
    return (
        <ol className="flex items-start gap-1" aria-label="Job progress">
            {STEPS.map((label, i) => {
                const done = i < current || status === "COMPLETED";
                const active = i === current && status !== "COMPLETED";
                const bar = done
                    ? "bg-emerald-500"
                    : active
                    ? paused
                        ? "bg-orange-500"
                        : "bg-blue-600"
                    : "bg-slate-200";
                return (
                    <li
                        key={label}
                        className="flex min-w-0 flex-1 flex-col gap-1"
                        aria-current={active ? "step" : undefined}
                    >
                        <span className={`h-1.5 rounded-full ${bar}`} />
                        <span
                            className={`flex items-center gap-0.5 truncate text-[11px] font-medium ${
                                active
                                    ? paused
                                        ? "text-orange-700"
                                        : "text-blue-700"
                                    : done
                                    ? "text-emerald-700"
                                    : "text-slate-400"
                            }`}
                        >
                            {done && <Check className="h-3 w-3 shrink-0" />}
                            {active && paused ? "Paused" : label}
                        </span>
                    </li>
                );
            })}
        </ol>
    );
}

function ActionTile({
    href,
    icon,
    label,
    external,
}: {
    href: string | null;
    icon: React.ReactNode;
    label: string;
    external?: boolean;
}) {
    const base =
        "flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold transition active:scale-[0.97]";
    if (!href) {
        return (
            <span
                className={`${base} border border-dashed border-slate-200 text-slate-400`}
                aria-disabled="true"
                title={`${label} unavailable: no phone number`}
            >
                {icon}
                {label}
            </span>
        );
    }
    return (
        <a
            href={href}
            {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
            className={`${base} bg-slate-100 text-slate-800 hover:bg-slate-200`}
        >
            {icon}
            {label}
        </a>
    );
}

/** Navigate · Waze · Call · WhatsApp in one thumb row. Navigation uses the
 *  property's coordinates when geocoded (rural plots), else the address. */
export function QuickActions({ job }: { job: TechnicianJob }) {
    const dest = { lat: job.property.geoLat, lng: job.property.geoLng, address: getAddress(job) };
    const phone = job.customer.phone;
    return (
        <div className="grid grid-cols-4 gap-2">
            <ActionTile href={googleMapsLink(dest)} external icon={<Navigation className="h-5 w-5" />} label="Navigate" />
            <ActionTile
                href={wazeLink(dest)}
                external
                icon={<Navigation className="h-5 w-5 rotate-45" />}
                label="Waze"
            />
            <ActionTile href={phone ? `tel:${phone}` : null} icon={<Phone className="h-5 w-5" />} label="Call" />
            <ActionTile
                href={whatsappLink(phone)}
                external
                icon={<MessageCircle className="h-5 w-5" />}
                label="WhatsApp"
            />
        </div>
    );
}
