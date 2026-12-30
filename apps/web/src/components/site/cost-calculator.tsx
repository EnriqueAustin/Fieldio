"use client";

import { useState } from "react";
import { CHECKED, MAX_USERS, planFor, rand, rivals } from "@/lib/site/compare";

export function CostCalculator() {
    const [users, setUsers] = useState(5);
    const plan = planFor(users);
    const rows = [
        { name: `Fieldio ${plan.name}`, note: "flat price", cost: plan.price, ours: true },
        ...Object.values(rivals).map((r) => ({ name: r.name, note: `${rand(r.perUser)} per user, excl. VAT`, cost: r.perUser * users, ours: false })),
    ];
    const max = Math.max(...rows.map((r) => r.cost));
    const cheaper = rows.filter((r) => !r.ours && r.cost < plan.price).map((r) => r.name);

    return (
        <div className="rounded-3xl bg-white p-6 ring-1 ring-line sm:p-8 lg:p-10">
            <div className="flex items-baseline justify-between gap-4">
                <label htmlFor="users" className="text-lg font-semibold">
                    How many people need a login?
                </label>
                <output htmlFor="users" className="text-4xl font-[720] tabular-nums tracking-[-0.02em]">
                    {users}
                </output>
            </div>
            <input
                id="users"
                type="range"
                min={1}
                max={MAX_USERS}
                value={users}
                onChange={(e) => setUsers(Number(e.target.value))}
                className="mt-3 h-11 w-full cursor-pointer accent-brand"
            />
            <ul className="mt-6 flex flex-col gap-6">
                {rows.map((r) => (
                    <li key={r.name}>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                            <p>
                                <span className="font-semibold">{r.name}</span> <span className="text-[0.95rem] text-mute">{r.note}</span>
                            </p>
                            <p className="tabular-nums">
                                <span className="text-xl font-semibold">{rand(r.cost)}</span> <span className="text-mute">a month</span>
                            </p>
                        </div>
                        <div aria-hidden="true" className="mt-2 h-3 rounded-full bg-paper">
                            <div
                                className={`h-full origin-left rounded-full transition-[width] duration-300 motion-reduce:transition-none ${r.ours ? "bg-brand" : "bg-ink/25"}`}
                                style={{ width: `${(r.cost / max) * 100}%` }}
                            />
                        </div>
                    </li>
                ))}
            </ul>
            <p aria-live="polite" className="mt-6 min-h-[3.25rem] leading-relaxed text-ink-soft">
                {cheaper.length > 0
                    ? `With ${users} users, ${cheaper.join(" and ")} ${cheaper.length > 1 ? "cost" : "costs"} less than Fieldio ${plan.name}. Your Fieldio price stays the same as you add people, up to the plan's limit.`
                    : "Your Fieldio price stays the same as you add people, up to the plan's limit."}
            </p>
            <p className="mt-4 text-[0.95rem] leading-relaxed text-mute">
                Lowest public monthly prices on{" "}
                <a href={rivals.servcraft.source} rel="nofollow noopener" target="_blank" className="underline underline-offset-4">
                    ServCraft's
                </a>{" "}
                and{" "}
                <a href={rivals.tradify.source} rel="nofollow noopener" target="_blank" className="underline underline-offset-4">
                    Tradify's
                </a>{" "}
                pricing pages, checked on {CHECKED}. They may have changed since, and plans differ in what they include.
            </p>
        </div>
    );
}
