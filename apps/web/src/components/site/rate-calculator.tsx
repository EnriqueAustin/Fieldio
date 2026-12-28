"use client";

import { useId, useState } from "react";
import { Field, box, heading } from "@/components/site/field";
import { VAT, calculateRate, parseAmount, rand, type RateInputs } from "@/lib/site/rate";

type Key = keyof RateInputs;

const EXAMPLE: Record<Key, string> = {
    ownerPay: "35 000",
    wages: "0",
    vans: "9 000",
    overheads: "6 000",
    people: "1",
    hoursPerDay: "5",
    daysPerWeek: "5",
    weeksOff: "6",
    margin: "15",
    travelMinutes: "40",
    includedMinutes: "30",
};

const LIMITS: Partial<Record<Key, number>> = { people: 500, hoursPerDay: 24, daysPerWeek: 7, weeksOff: 51, margin: 90, travelMinutes: 600 };

export function RateCalculator({ pageUrl, trialHref }: { pageUrl: string; trialHref: string }) {
    const [values, setValues] = useState(EXAMPLE);
    const [vat, setVat] = useState(false);
    const includedId = useId();

    const set = (key: Key, v: string) => setValues((old) => ({ ...old, [key]: v }));
    const bind = (key: Key, hint: string) => {
        const max = LIMITS[key];
        const warn = max !== undefined && parseAmount(values[key]) > max;
        return {
            value: values[key],
            onChange: (v: string) => set(key, v),
            note: warn ? `The most you can enter here is ${max}. We've used ${max}.` : hint,
            warn,
            inputMode: "decimal" as const,
            selectOnFocus: true,
        };
    };

    const inputs = Object.fromEntries(
        Object.entries(values).map(([key, text]) => [key, Math.min(parseAmount(text), LIMITS[key as Key] ?? Infinity)]),
    ) as RateInputs;
    const result = calculateRate(inputs);
    const isExample = values === EXAMPLE;
    const withVat = (n: number) => rand(n * (1 + VAT));
    const vatNote = vat ? " excl. VAT" : "";

    const shareText = result
        ? [
              `My hourly rate: ${rand(result.rate)}${vatNote}`,
              ...(result.callOut > 0 ? [`My call-out fee: ${rand(result.callOut)}${vatNote}`] : []),
              `Break-even: ${rand(result.breakEven)} an hour`,
              `Worked out with ${pageUrl}`,
          ].join("\n")
        : "";

    return (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_25rem] lg:items-start lg:gap-16">
            <form onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-10 lg:gap-12">
                <fieldset>
                    <legend className={heading}>What it costs to run the business each month</legend>
                    <div className="mt-5 grid items-end gap-x-6 gap-y-6 sm:grid-cols-2">
                        <Field label="Your own pay" prefix="R" {...bind("ownerPay", "Before tax. Pay yourself what the job is worth.")} />
                        <Field label="Wages for everyone else" prefix="R" {...bind("wages", "Techs, assistants and office. Use 0 if it's only you.")} />
                        <Field label="Vans and fuel" prefix="R" {...bind("vans", "Repayments, fuel, tyres, services and insurance.")} />
                        <Field label="Other running costs" prefix="R" {...bind("overheads", "Tools, phones, rent, insurance, accountant, adverts.")} />
                    </div>
                </fieldset>

                <fieldset>
                    <legend className={heading}>The hours you can charge for</legend>
                    <div className="mt-5 grid items-end gap-x-6 gap-y-6 sm:grid-cols-2">
                        <Field
                            label="People who do charged work"
                            {...bind("people", "Count yourself if you work on jobs. Leave out assistants you don't charge for.")}
                        />
                        <Field
                            label="Charged hours per person per day"
                            suffix="hours"
                            {...bind("hoursPerDay", "Leave out quoting, buying parts, admin and driving you don't charge for.")}
                        />
                        <Field label="Working days a week" suffix="days" {...bind("daysPerWeek", "The days you take normal bookings.")} />
                        <Field label="Weeks off a year" suffix="weeks" {...bind("weeksOff", "Leave, sick days and about two weeks of public holidays.")} />
                    </div>
                </fieldset>

                <fieldset>
                    <legend className={heading}>Profit and call-outs</legend>
                    <div className="mt-5 grid items-end gap-x-6 gap-y-6 sm:grid-cols-2">
                        <Field label="Profit margin" suffix="%" {...bind("margin", "At 15%, you keep R15 of every R100.")} />
                        <Field
                            label="Driving time for a call-out"
                            suffix="minutes"
                            {...bind("travelMinutes", "There and back. Fuel is already in your van costs.")}
                        />
                        <div className="flex flex-col">
                            <label htmlFor={includedId} className="font-semibold">
                                Time on site included in the call-out
                            </label>
                            <div className={`${box} mt-2`}>
                                <select
                                    id={includedId}
                                    value={values.includedMinutes}
                                    onChange={(e) => set("includedMinutes", e.target.value)}
                                    className="min-h-13 w-full rounded-xl bg-transparent px-3 text-[1.1rem] outline-none"
                                >
                                    <option value="0">None</option>
                                    <option value="30">First 30 minutes</option>
                                    <option value="60">First hour</option>
                                </select>
                            </div>
                        </div>
                        <label className="flex min-h-13 cursor-pointer items-center gap-3 font-semibold">
                            <input type="checkbox" checked={vat} onChange={(e) => setVat(e.target.checked)} className="size-6 shrink-0 accent-brand" />
                            I&apos;m registered for VAT
                        </label>
                    </div>
                    {vat && (
                        <p className="mt-4 leading-relaxed text-ink-soft">
                            Enter your costs without the VAT you claim back. We'll show your prices with 15% VAT added.
                        </p>
                    )}
                </fieldset>
                {result && (
                    <a
                        href="#result"
                        className="sticky bottom-3 z-30 flex min-h-14 items-center justify-between gap-4 rounded-full bg-brand px-6 font-semibold text-white shadow-[0_6px_20px_rgb(15_23_42/0.25)] lg:hidden"
                        data-rate-bar
                    >
                        <span className="tabular-nums">{rand(result.rate)} an hour</span>
                        <span className="underline decoration-white/60 underline-offset-4">See result</span>
                    </a>
                )}
            </form>

            <section id="result" aria-label="Your result" className="scroll-mt-6 rounded-3xl bg-ink p-6 text-white sm:p-8 lg:sticky lg:top-6">
                {result ? (
                    <>
                        <div aria-live="polite" aria-atomic="true">
                            <p className="text-white/80">{isExample ? "Example rate. Change the figures to yours." : "Charge at least"}</p>
                            <p className="mt-3 flex flex-wrap items-baseline gap-x-2">
                                <span className="tabular-nums text-[3.6rem] font-[720] leading-none tracking-[-0.03em]">{rand(result.rate)}</span>
                                <span className="text-lg text-white/80">an hour{vatNote}</span>
                            </p>
                            {vat && <p className="tabular-nums mt-2 text-white/80">{withVat(result.rate)} with VAT</p>}
                            {result.callOut > 0 && (
                                <p className="mt-6 text-lg">
                                    Call-out fee: <strong className="tabular-nums font-semibold">{rand(result.callOut)}</strong>
                                    {vatNote}
                                    {vat && <span className="tabular-nums block text-base text-white/80">{withVat(result.callOut)} with VAT</span>}
                                </p>
                            )}
                        </div>
                        <h2 className="mt-7 border-t border-white/20 pt-5 font-semibold">Where each hour goes</h2>
                        <dl className="mt-3 flex flex-col gap-2">
                            {result.split.map((s) => (
                                <div key={s.label} className="flex justify-between gap-4">
                                    <dt className="text-white/80">{s.label}</dt>
                                    <dd className="tabular-nums font-medium">{rand(s.amount)}</dd>
                                </div>
                            ))}
                        </dl>
                        <p className="mt-5 leading-relaxed text-white/80">
                            Below <span className="tabular-nums font-semibold text-white">{rand(result.breakEven)}</span> an hour you lose money. This is based
                            on <span className="tabular-nums">{result.hours.toLocaleString("en-US").replace(/,/g, "\u00a0")}</span> charged hours a year.
                        </p>
                        <a
                            href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                            target="_blank"
                            rel="noopener"
                            className="mt-6 flex min-h-13 items-center justify-center rounded-full bg-white px-6 text-center font-semibold text-ink transition-colors hover:bg-brand-wash"
                        >
                            Send this result on WhatsApp
                        </a>
                    </>
                ) : (
                    <p aria-live="polite" className="text-lg leading-relaxed">
                        Add at least one monthly cost, one person and some charged hours to see your rate.
                    </p>
                )}
                <p className="mt-6 border-t border-white/20 pt-5 leading-relaxed text-white/80">
                    Fieldio keeps your labour rate in a price book, ready for your quotes and invoices.{" "}
                    <a
                        href={trialHref}
                        target="_blank"
                        rel="noopener"
                        className="font-semibold text-white underline decoration-white/50 underline-offset-4 hover:decoration-white"
                    >
                        Try it free for 14 days
                    </a>
                </p>
            </section>
        </div>
    );
}
