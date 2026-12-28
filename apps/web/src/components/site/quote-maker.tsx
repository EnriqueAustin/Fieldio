"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Field, box, heading } from "@/components/site/field";
import { EMPTY_DRAFT, EMPTY_LINE, buildQuote, fileName, isoDate, missing, nextNumber, quoteMessage, type QuoteDraft, type QuoteLine } from "@/lib/site/quote";

const STORE = "fieldio-quote";
const textarea = "w-full resize-y rounded-xl bg-transparent px-4 py-3 text-[1.1rem] leading-normal outline-none";
const small = "inline-flex min-h-11 items-center font-semibold underline decoration-ink/40 underline-offset-4 hover:decoration-ink";
const pill = "flex min-h-13 w-full items-center justify-center rounded-full px-6 text-center font-semibold transition-colors";

const loadPdf = () => import("@/lib/site/quote-pdf");

function loadDraft(): QuoteDraft {
    const fresh = { ...EMPTY_DRAFT, date: isoDate(new Date()) };
    try {
        const saved = JSON.parse(localStorage.getItem(STORE) ?? "null");
        return saved && Array.isArray(saved.lines) && saved.lines.length > 0 ? { ...fresh, ...saved } : fresh;
    } catch {
        return fresh;
    }
}

function sharesFiles(): boolean {
    try {
        return matchMedia("(pointer: coarse)").matches && navigator.canShare({ files: [new File([""], "quote.pdf", { type: "application/pdf" })] });
    } catch {
        return false;
    }
}

function download(file: File) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function QuoteMaker() {
    const [draft, setDraft] = useState(EMPTY_DRAFT);
    const [madeWith, setMadeWith] = useState("Made with the Fieldio free quote maker");
    const [ready, setReady] = useState(false);
    const [canShare, setCanShare] = useState(false);
    const [problem, setProblem] = useState("");
    const [confirming, setConfirming] = useState<"new" | "delete" | null>(null);
    const linesRef = useRef<HTMLDivElement>(null);
    const focusLast = useRef(false);
    const uid = useId();

    useEffect(() => {
        setDraft(loadDraft());
        setCanShare(sharesFiles());
        setMadeWith(`Made with the free quote maker at ${window.location.host}`);
        setReady(true);
        // Phones only allow sharing shortly after a tap, so the PDF code has to be loaded before then.
        loadPdf().catch(() => {});
    }, []);

    useEffect(() => {
        if (!ready) return;
        try {
            localStorage.setItem(STORE, JSON.stringify(draft));
        } catch {}
    }, [draft, ready]);

    useEffect(() => {
        if (!focusLast.current) return;
        focusLast.current = false;
        Array.from(linesRef.current?.querySelectorAll("textarea") ?? [])
            .at(-1)
            ?.focus();
    }, [draft.lines.length]);

    const change = (patch: Partial<QuoteDraft>) => {
        setProblem("");
        setDraft((old) => ({ ...old, ...patch }));
    };
    const bind = (key: Exclude<keyof QuoteDraft, "lines" | "vatRegistered">) => ({
        value: draft[key],
        onChange: (v: string) => change({ [key]: v }),
    });
    const changeLine = (id: number, patch: Partial<QuoteLine>) => change({ lines: draft.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
    const addLine = (preset?: Partial<QuoteLine>) => {
        focusLast.current = true;
        change({ lines: [...draft.lines, { ...EMPTY_LINE, ...preset, id: Math.max(...draft.lines.map((l) => l.id)) + 1 }] });
    };

    const quote = buildQuote(draft);
    const complete = () => {
        const gaps = missing(quote);
        setProblem(gaps.length ? `Add ${gaps.join(" and ").replace(/ and (?=.* and )/, ", ")} first.` : "");
        return gaps.length === 0;
    };

    const sendPdf = async (how: "share" | "download") => {
        if (!complete()) return;
        try {
            const { quotePdf } = await loadPdf();
            const file = new File([quotePdf(quote, madeWith)], fileName(quote), { type: "application/pdf" });
            if (how === "download") download(file);
            else await navigator.share({ files: [file] });
        } catch (e) {
            if (e instanceof DOMException && e.name === "AbortError") return;
            setProblem(
                how === "share"
                    ? "Your phone couldn't share the PDF. Try Download PDF instead."
                    : "The PDF couldn't be made. Check your connection and try again.",
            );
        }
    };

    const confirmed = () => {
        const { business, phone, email, vatRegistered, vatNumber, notes, deposit, validDays, number } = draft;
        const kept = confirming === "new" ? { business, phone, email, vatRegistered, vatNumber, notes, deposit, validDays, number: nextNumber(number) } : {};
        change({ ...EMPTY_DRAFT, date: isoDate(new Date()), ...kept });
        setConfirming(null);
    };

    return (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_27rem] lg:items-start lg:gap-16">
            <form onSubmit={(e) => e.preventDefault()} className="flex min-w-0 flex-col gap-10 lg:gap-12">
                <fieldset disabled={!ready} className="min-w-0">
                    <legend className={heading}>Your business</legend>
                    <div className="mt-5 grid items-end gap-6 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                            <Field label="Business name" autoComplete="organization" maxLength={100} {...bind("business")} />
                        </div>
                        <Field label="Phone" type="tel" autoComplete="tel" maxLength={40} {...bind("phone")} />
                        <Field label="Email" type="email" autoComplete="email" maxLength={100} {...bind("email")} />
                        <label className="flex min-h-13 cursor-pointer items-center gap-3 font-semibold">
                            <input
                                type="checkbox"
                                checked={draft.vatRegistered}
                                onChange={(e) => change({ vatRegistered: e.target.checked })}
                                className="size-6 shrink-0 accent-brand"
                            />
                            I&apos;m registered for VAT
                        </label>
                        {draft.vatRegistered && <Field label="VAT number" inputMode="numeric" maxLength={20} {...bind("vatNumber")} />}
                    </div>
                </fieldset>

                <fieldset disabled={!ready} className="min-w-0">
                    <legend className={heading}>Your customer</legend>
                    <div className="mt-5 grid items-end gap-6 sm:grid-cols-2">
                        <Field label="Customer's name" maxLength={100} {...bind("customer")} />
                        <Field label="Address of the job" maxLength={200} {...bind("address")} />
                    </div>
                </fieldset>

                <fieldset disabled={!ready} className="min-w-0">
                    <legend className={heading}>What you're quoting for</legend>
                    <p className="mt-2 leading-relaxed text-mute">
                        {draft.vatRegistered ? "Enter prices without VAT. We add 15% at the end." : "Labour, materials and call-out fee."}
                    </p>
                    <div ref={linesRef} className="mt-5 flex flex-col gap-8">
                        {draft.lines.map((l, i) => (
                            <div key={l.id} role="group" aria-label={`Item ${i + 1}`} className="flex flex-col gap-4 border-b border-line pb-6">
                                <div>
                                    <label htmlFor={`${uid}-d${l.id}`} className="font-semibold">
                                        Item {i + 1}
                                    </label>
                                    <div className={`${box} mt-2`}>
                                        <textarea
                                            id={`${uid}-d${l.id}`}
                                            rows={1}
                                            maxLength={500}
                                            value={l.description}
                                            onChange={(e) => changeLine(l.id, { description: e.target.value })}
                                            placeholder={i === 0 ? "e.g. Supply and fit 150 litre geyser" : undefined}
                                            className={`${textarea} [field-sizing:content]`}
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-end gap-4">
                                    <Field
                                        label="Quantity"
                                        inputMode="decimal"
                                        maxLength={10}
                                        selectOnFocus
                                        value={l.qty}
                                        onChange={(qty) => changeLine(l.id, { qty })}
                                    />
                                    <Field
                                        label="Price each"
                                        prefix="R"
                                        inputMode="decimal"
                                        maxLength={14}
                                        value={l.price}
                                        onChange={(price) => changeLine(l.id, { price })}
                                    />
                                    {draft.lines.length > 1 && (
                                        <button
                                            type="button"
                                            aria-label={`Remove item ${i + 1}`}
                                            onClick={() => change({ lines: draft.lines.filter((x) => x.id !== l.id) })}
                                            className={`${small} mb-1`}
                                        >
                                            Remove
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                    <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
                        <button
                            type="button"
                            onClick={() => addLine()}
                            className="inline-flex min-h-13 items-center rounded-full border border-ink/30 bg-white px-6 font-semibold transition-colors hover:border-ink"
                        >
                            Add another item
                        </button>
                        {/* Starts with the minus because iPhone number keypads don't have one. */}
                        <button type="button" onClick={() => addLine({ description: "Discount", price: "-" })} className={small}>
                            Add a discount
                        </button>
                    </div>
                </fieldset>

                <fieldset disabled={!ready} className="min-w-0">
                    <legend className={heading}>Quote details</legend>
                    <div className="mt-5 grid items-end gap-6 sm:grid-cols-2">
                        <Field label="Quote number" maxLength={30} {...bind("number")} />
                        <Field label="Date" type="date" {...bind("date")} />
                        <div className="flex flex-col">
                            <label htmlFor={`${uid}-valid`} className="font-semibold">
                                Valid for
                            </label>
                            <div className={`${box} mt-2`}>
                                <select
                                    id={`${uid}-valid`}
                                    value={draft.validDays}
                                    onChange={(e) => change({ validDays: e.target.value })}
                                    className="min-h-13 w-full rounded-xl bg-transparent px-3 text-[1.1rem] outline-none"
                                >
                                    {[7, 14, 30, 60].map((n) => (
                                        <option key={n} value={n}>
                                            {n} days
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <Field label="Deposit, if you want one" suffix="%" inputMode="decimal" maxLength={5} {...bind("deposit")} />
                        <div className="sm:col-span-2">
                            <label htmlFor={`${uid}-notes`} className="font-semibold">
                                Notes for the customer
                            </label>
                            <p id={`${uid}-notes-hint`} className="mt-1 text-[0.95rem] leading-snug text-mute">
                                What isn't included, your guarantee, your bank details.
                            </p>
                            <div className={`${box} mt-2`}>
                                <textarea
                                    id={`${uid}-notes`}
                                    aria-describedby={`${uid}-notes-hint`}
                                    rows={4}
                                    maxLength={2000}
                                    value={draft.notes}
                                    onChange={(e) => change({ notes: e.target.value })}
                                    className={textarea}
                                />
                            </div>
                        </div>
                    </div>
                </fieldset>
                {quote.totalCents > 0 && (
                    <a
                        href="#quote"
                        className="sticky bottom-3 z-30 flex min-h-14 items-center justify-between gap-4 rounded-full bg-brand px-6 font-semibold text-white shadow-[0_6px_20px_rgb(15_23_42/0.25)] lg:hidden"
                    >
                        <span className="tabular-nums">Total {quote.total}</span>
                        <span className="underline decoration-white/60 underline-offset-4">See quote</span>
                    </a>
                )}
            </form>

            <section id="quote" aria-label="Your quote" className="min-w-0 scroll-mt-6 lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100svh-3rem)] lg:flex-col">
                <div
                    tabIndex={0}
                    role="group"
                    aria-label="Preview"
                    className="border border-line bg-white p-6 lg:min-h-40 lg:overflow-y-auto [overflow-wrap:anywhere] sm:p-8"
                >
                    <div className="flex justify-between gap-6">
                        <p className={`text-xl font-semibold leading-tight ${quote.business ? "" : "text-mute"}`}>{quote.business || "Your business name"}</p>
                        <p className="shrink-0 text-right font-semibold">
                            Quote<span className="block max-w-[9rem] font-normal text-mute">{quote.number}</span>
                        </p>
                    </div>
                    {quote.contact.map((c) => (
                        <p key={c} className="mt-1 text-[0.95rem] text-mute">
                            {c}
                        </p>
                    ))}
                    <div className="mt-6 border-t border-line pt-5 text-[0.95rem]">
                        <p className="text-mute">Quote for</p>
                        <p className={`mt-1 text-base font-semibold ${quote.customer ? "" : "text-mute"}`}>{quote.customer || "Your customer"}</p>
                        {quote.address && <p className="mt-0.5">{quote.address}</p>}
                        {quote.date && (
                            <p className="mt-3 text-mute">
                                {quote.date}, valid until {quote.validUntil}
                            </p>
                        )}
                    </div>
                    <ul className="mt-5 border-t border-ink">
                        {quote.lines.length === 0 && <li className="border-b border-line py-4 text-mute">Your items show here.</li>}
                        {quote.lines.map((l) => (
                            <li key={l.id} className="flex justify-between gap-5 border-b border-line py-3">
                                <span className="min-w-0 whitespace-pre-line">
                                    {l.description}
                                    {l.qty !== "1" && (
                                        <span className="tabular-nums block text-[0.95rem] text-mute">
                                            {l.qty} x {l.price}
                                        </span>
                                    )}
                                </span>
                                <span className="tabular-nums shrink-0">{l.total}</span>
                            </li>
                        ))}
                    </ul>
                    <dl className="mt-4 flex flex-col gap-1.5">
                        {quote.totals.map((t) => (
                            <div key={t.label} className="flex justify-between gap-4 text-mute">
                                <dt>{t.label}</dt>
                                <dd className="tabular-nums">{t.amount}</dd>
                            </div>
                        ))}
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-xl font-semibold">
                            <dt>Total</dt>
                            <dd className="tabular-nums">{quote.total}</dd>
                        </div>
                        {quote.deposit && (
                            <div className="flex justify-between gap-4">
                                <dt>{quote.deposit.label}</dt>
                                <dd className="tabular-nums shrink-0">{quote.deposit.amount}</dd>
                            </div>
                        )}
                    </dl>
                    {quote.notes && <p className="mt-5 whitespace-pre-line border-t border-line pt-4 text-[0.95rem] leading-relaxed">{quote.notes}</p>}
                    <p className="mt-6 text-[0.8rem] text-mute">{madeWith}</p>
                </div>

                <div className="mt-6 flex shrink-0 flex-col gap-3">
                    <p role="alert" className="font-medium text-copper-deep empty:hidden">
                        {problem}
                    </p>
                    {canShare && (
                        <button type="button" onClick={() => sendPdf("share")} className={`${pill} bg-ink text-white hover:bg-ink-soft`}>
                            Share the PDF
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => sendPdf("download")}
                        className={`${pill} ${canShare ? "border border-ink/30 bg-white hover:border-ink" : "bg-ink text-white hover:bg-ink-soft"}`}
                    >
                        Download PDF
                    </button>
                    <a
                        href={`https://wa.me/?text=${encodeURIComponent(quoteMessage(quote))}`}
                        target="_blank"
                        rel="noopener"
                        onClick={(e) => {
                            if (!complete()) e.preventDefault();
                        }}
                        className={`${pill} border border-ink/30 bg-white hover:border-ink`}
                    >
                        Send as a WhatsApp message
                    </a>
                    {confirming ? (
                        <div role="group" aria-label="Confirm" className="mt-2">
                            <p>
                                {confirming === "new"
                                    ? "This clears the customer and items. Your business details stay."
                                    : "This deletes everything you typed here, including your business details."}
                            </p>
                            <div className="flex gap-x-6">
                                <button type="button" autoFocus onClick={confirmed} className={small}>
                                    {confirming === "new" ? "Start new quote" : "Delete everything"}
                                </button>
                                <button type="button" onClick={() => setConfirming(null)} className={small}>
                                    Cancel
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="mt-1 flex flex-wrap gap-x-6">
                            <button type="button" onClick={() => setConfirming("new")} className={small}>
                                New quote
                            </button>
                            <button type="button" onClick={() => setConfirming("delete")} className={small}>
                                Delete my details
                            </button>
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}
