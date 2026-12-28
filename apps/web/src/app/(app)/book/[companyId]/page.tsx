'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { TurnstileWidget } from '@/components/public/turnstile-widget';
import { LegalLinks } from '@/components/public/legal-links';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

const PROVINCES = [
    'Eastern Cape',
    'Free State',
    'Gauteng',
    'KwaZulu-Natal',
    'Limpopo',
    'Mpumalanga',
    'North West',
    'Northern Cape',
    'Western Cape',
];

const PHONE_HINT = 'Enter a valid phone number, for example 082 123 4567';

/** SA numbers in any common format, or an international number with a leading +. Mirrors the API check. */
function isPlausiblePhone(value: string) {
    if (!/^[+\d\s()\-.]+$/.test(value)) return false;
    const digits = value.replace(/\D/g, '');
    const sa =
        (digits.startsWith('0027') && digits.length === 13) ||
        (digits.startsWith('27') && digits.length === 11) ||
        (digits.startsWith('0') && digits.length === 10);
    return sa || /^\+\d{8,15}$/.test(value.replace(/[^\d+]/g, ''));
}

const DESCRIPTION_MAX = 2000;

interface Window {
    start: string;
    end: string;
}

interface WindowsResponse {
    companyName: string;
    timeZone: string;
    windowMinutes: number;
    windows: Window[];
}

export default function BookPage() {
    const { companyId } = useParams<{ companyId: string }>();
    const [submitting, setSubmitting] = useState(false);
    const [done, setDone] = useState<{ when: string | null } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
    const [descriptionLength, setDescriptionLength] = useState(0);
    const [info, setInfo] = useState<WindowsResponse | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [closed, setClosed] = useState<string | null>(null);
    const [day, setDay] = useState<string | null>(null);
    const [slot, setSlot] = useState<string | null>(null);
    const [captchaToken, setCaptchaToken] = useState<string | null>(null);
    const [captchaKey, setCaptchaKey] = useState(0);
    const [captchaLoadFailed, setCaptchaLoadFailed] = useState(false);
    const onCaptchaLoadError = useCallback(() => setCaptchaLoadFailed(true), []);

    const loadWindows = () =>
        fetch(`${API}/public/bookings/${companyId}/windows`)
            .then(async (r) => {
                const d = await r.json();
                if (r.status === 409) return setClosed(d.message);
                if (d.status !== 'success') throw new Error();
                setInfo(d.data);
                setLoadFailed(false);
            })
            .catch(() => setLoadFailed(true));

    useEffect(() => {
        void loadWindows();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [companyId]);

    const tz = info?.timeZone ?? 'Africa/Johannesburg';
    const fmt = useMemo(
        () => ({
            dayKey: new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }),
            dayName: new Intl.DateTimeFormat('en-ZA', { timeZone: tz, weekday: 'short' }),
            dayNum: new Intl.DateTimeFormat('en-ZA', { timeZone: tz, day: 'numeric', month: 'short' }),
            time: new Intl.DateTimeFormat('en-ZA', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }),
            longDay: new Intl.DateTimeFormat('en-ZA', {
                timeZone: tz,
                weekday: 'long',
                day: 'numeric',
                month: 'long',
            }),
        }),
        [tz]
    );

    // Windows grouped by the company's local date.
    const days = useMemo(() => {
        const map = new Map<string, Window[]>();
        for (const w of info?.windows ?? []) {
            const key = fmt.dayKey.format(new Date(w.start));
            map.set(key, [...(map.get(key) ?? []), w]);
        }
        return [...map.entries()].map(([key, windows]) => ({ key, windows }));
    }, [info, fmt]);

    useEffect(() => {
        if (!day && days.length) setDay(days[0].key);
    }, [days, day]);

    const chosen = info?.windows.find((w) => w.start === slot) ?? null;

    const clearFieldError = (name: string) =>
        setFieldErrors((prev) => {
            if (!prev[name]) return prev;
            const { [name]: _removed, ...rest } = prev;
            return rest;
        });

    const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setError(null);
        const fd = new FormData(e.currentTarget);
        const phone = String(fd.get('phone') ?? '').trim();
        if (phone && !isPlausiblePhone(phone)) {
            setFieldErrors({ phone: PHONE_HINT });
            document.getElementById('phone')?.focus();
            return;
        }
        setFieldErrors({});
        setSubmitting(true);
        const body: Record<string, unknown> = {};
        for (const [k, v] of fd.entries()) {
            const s = String(v).trim();
            if (s) body[k] = s;
        }
        if (slot) body.preferredDate = slot;
        body.urgent = fd.get("urgent") === "on";
        if (TURNSTILE_SITE_KEY) {
            if (!captchaToken) {
                setError('Please tick the "I am human" check first.');
                setSubmitting(false);
                return;
            }
            body.captchaToken = captchaToken;
        }
        try {
            const res = await fetch(`${API}/public/bookings/${companyId}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            });
            const data = await res.json();
            if (res.status === 400 && Array.isArray(data.errors) && data.errors.length) {
                const byField: Record<string, string> = {};
                for (const err of data.errors as Array<{ field?: string; message?: string }>) {
                    if (err.field && err.message && !byField[err.field]) byField[err.field] = err.message;
                }
                if (Object.keys(byField).length) {
                    setFieldErrors(byField);
                    throw new Error('Please check the highlighted fields and try again.');
                }
            }
            if (res.status === 409) {
                setSlot(null);
                void loadWindows();
            }
            if (data.status !== 'success') throw new Error(data.message ?? 'Something went wrong. Please try again.');
            setDone({
                when: chosen
                    ? `${fmt.longDay.format(new Date(chosen.start))}, between ${fmt.time.format(new Date(chosen.start))} and ${fmt.time.format(new Date(chosen.end))}`
                    : null,
            });
        } catch (err: any) {
            setError(err.message);
            // Tokens are single-use, so any retry needs a fresh check.
            if (TURNSTILE_SITE_KEY) setCaptchaKey((k) => k + 1);
        } finally {
            setSubmitting(false);
        }
    };

    if (done) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
                <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">
                        ✓
                    </div>
                    <h1 className="mt-4 text-xl font-semibold">Request received</h1>
                    <p className="mt-2 text-slate-600">
                        {done.when
                            ? `You asked for ${done.when}. ${info?.companyName ?? 'We'} will confirm the time with you shortly.`
                            : `${info?.companyName ?? 'We'} will be in touch shortly to book a time.`}
                    </p>
                </div>
            </div>
        );
    }

    if (closed) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
                <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                    <h1 className="text-xl font-semibold">Online booking is closed</h1>
                    <p className="mt-2 text-slate-600">{closed}</p>
                </div>
            </div>
        );
    }

    const activeDay = days.find((d) => d.key === day);

    return (
        <div className="min-h-screen bg-slate-50 px-4 py-10">
            <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                {info?.companyName && (
                    <div className="text-sm font-semibold uppercase tracking-wide text-slate-500">{info.companyName}</div>
                )}
                <h1 className="mt-1 text-2xl font-semibold">Book a visit</h1>
                <p className="mt-1 text-sm text-slate-600">
                    Pick a time that suits you and tell us what you need. We&apos;ll confirm by phone or WhatsApp.
                </p>

                <form onSubmit={onSubmit} className="mt-6 grid grid-cols-1 gap-5">
                    {/* When */}
                    <section className="min-w-0 space-y-3">
                        <div className="text-sm font-medium text-slate-700">When suits you?</div>
                        {loadFailed ? (
                            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                                We couldn&apos;t load available times. Send your request anyway and we&apos;ll call you to book.
                            </p>
                        ) : !info ? (
                            <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
                        ) : days.length === 0 ? (
                            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
                                No online times are open in the next two weeks. Send your request and we&apos;ll call you.
                            </p>
                        ) : (
                            <>
                                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="listbox" aria-label="Day">
                                    {days.map((d) => {
                                        const date = new Date(d.windows[0].start);
                                        const active = d.key === day;
                                        return (
                                            <button
                                                key={d.key}
                                                type="button"
                                                role="option"
                                                aria-selected={active}
                                                onClick={() => {
                                                    setDay(d.key);
                                                    setSlot(null);
                                                }}
                                                className={`flex min-w-[64px] shrink-0 flex-col items-center rounded-xl border px-3 py-2 text-sm transition ${
                                                    active
                                                        ? 'border-slate-900 bg-slate-900 text-white'
                                                        : 'border-slate-200 bg-white hover:border-slate-400'
                                                }`}
                                            >
                                                <span className="text-xs opacity-80">{fmt.dayName.format(date)}</span>
                                                <span className="font-semibold">{fmt.dayNum.format(date)}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                                {activeDay && (
                                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="listbox" aria-label="Arrival window">
                                        {activeDay.windows.map((w) => {
                                            const active = w.start === slot;
                                            return (
                                                <button
                                                    key={w.start}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={active}
                                                    onClick={() => setSlot(active ? null : w.start)}
                                                    className={`rounded-xl border px-3 py-2.5 text-sm font-medium tabular-nums transition ${
                                                        active
                                                            ? 'border-blue-600 bg-blue-600 text-white'
                                                            : 'border-slate-200 hover:border-slate-400'
                                                    }`}
                                                >
                                                    {fmt.time.format(new Date(w.start))}–{fmt.time.format(new Date(w.end))}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                                <p className="text-xs text-slate-500">
                                    {chosen
                                        ? `Arrival between ${fmt.time.format(new Date(chosen.start))} and ${fmt.time.format(new Date(chosen.end))}.`
                                        : 'Optional: skip this and we’ll call you to book a time.'}
                                </p>
                            </>
                        )}
                    </section>

                    {/* Who and where */}
                    <section className="grid min-w-0 gap-4">
                        <Field label="Your name" name="name" required autoComplete="name" maxLength={80} errors={fieldErrors} onEdit={clearFieldError} />
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Mobile number" name="phone" type="tel" required autoComplete="tel" maxLength={30} placeholder="082 123 4567" errors={fieldErrors} onEdit={clearFieldError} />
                            <Field label="Email (optional)" name="email" type="email" autoComplete="email" maxLength={200} errors={fieldErrors} onEdit={clearFieldError} />
                        </div>
                        <Field label="Street address" name="addressLine1" required autoComplete="street-address" maxLength={200} errors={fieldErrors} onEdit={clearFieldError} />
                        <div className="grid gap-4 sm:grid-cols-3">
                            <Field label="Suburb / town" name="city" required autoComplete="address-level2" maxLength={80} errors={fieldErrors} onEdit={clearFieldError} />
                            <div>
                                <label htmlFor="state" className="mb-1 block text-sm font-medium text-slate-700">
                                    Province
                                </label>
                                <select
                                    id="state"
                                    name="state"
                                    defaultValue=""
                                    className="h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                                >
                                    <option value="">Choose…</option>
                                    {PROVINCES.map((p) => (
                                        <option key={p}>{p}</option>
                                    ))}
                                </select>
                            </div>
                            <Field label="Postal code" name="zip" inputMode="numeric" autoComplete="postal-code" maxLength={20} errors={fieldErrors} onEdit={clearFieldError} />
                        </div>
                    </section>

                    <section className="grid min-w-0 gap-4">
                        <label className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-sm">
                            <input type="checkbox" name="urgent" className="mt-0.5 h-4 w-4 accent-rose-600" />
                            <span>
                                <span className="font-semibold text-rose-800">This is an emergency</span>
                                <span className="block text-xs text-rose-700">
                                    Burst pipe, flooding, no water or power, sparks or a gas smell. We&apos;ll phone you first.
                                </span>
                            </span>
                        </label>
                        <Field label="Type of work" name="serviceType" placeholder="e.g. burst geyser, DB board, leak" maxLength={120} errors={fieldErrors} onEdit={clearFieldError} />
                        <div>
                            <label htmlFor="description" className="mb-1 block text-sm font-medium text-slate-700">
                                What&apos;s going on?
                            </label>
                            <textarea
                                id="description"
                                name="description"
                                required
                                minLength={5}
                                maxLength={DESCRIPTION_MAX}
                                rows={4}
                                aria-invalid={!!fieldErrors.description}
                                aria-describedby="description-help"
                                onChange={(e) => {
                                    setDescriptionLength(e.target.value.length);
                                    clearFieldError('description');
                                }}
                                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 ${
                                    fieldErrors.description ? 'border-rose-400' : 'border-slate-300'
                                }`}
                            />
                            <div id="description-help" className="mt-1 flex justify-between gap-3 text-xs">
                                <span className="text-rose-700">{fieldErrors.description}</span>
                                <span className="shrink-0 tabular-nums text-slate-500">
                                    {descriptionLength}/{DESCRIPTION_MAX}
                                </span>
                            </div>
                        </div>
                    </section>

                    {TURNSTILE_SITE_KEY && (
                        <div>
                            <TurnstileWidget
                                key={captchaKey}
                                siteKey={TURNSTILE_SITE_KEY}
                                onToken={setCaptchaToken}
                                onLoadError={onCaptchaLoadError}
                            />
                            {captchaLoadFailed && (
                                <p className="mt-1 text-xs text-rose-700">
                                    The security check didn&apos;t load. Check your connection and refresh the page.
                                </p>
                            )}
                        </div>
                    )}

                    {error && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

                    <p className="text-xs text-slate-500">
                        We use your details only to contact you about this request and to book and carry out the work.
                        {info?.companyName ? ` ${info.companyName} is responsible for your information.` : ''} We may message you by SMS, WhatsApp or email
                        about this visit; reply STOP to any message to opt out. See our{' '}
                        <Link href="/privacy" className="underline underline-offset-2">
                            privacy notice
                        </Link>
                        .
                    </p>

                    <button
                        type="submit"
                        disabled={submitting}
                        className="rounded-xl bg-slate-900 py-3 font-medium text-white transition hover:bg-slate-800 disabled:opacity-60"
                    >
                        {submitting ? 'Sending…' : chosen ? 'Request this time' : 'Send request'}
                    </button>
                </form>
                <LegalLinks className="mt-4" />
            </div>
        </div>
    );
}

function Field({
    label,
    name,
    type = 'text',
    required,
    placeholder,
    autoComplete,
    inputMode,
    maxLength,
    errors,
    onEdit,
}: {
    label: string;
    name: string;
    type?: string;
    required?: boolean;
    placeholder?: string;
    autoComplete?: string;
    inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
    maxLength?: number;
    errors: Record<string, string>;
    onEdit: (name: string) => void;
}) {
    const error = errors[name];
    return (
        <div>
            <label htmlFor={name} className="mb-1 block text-sm font-medium text-slate-700">
                {label}
            </label>
            <input
                id={name}
                name={name}
                type={type}
                required={required}
                placeholder={placeholder}
                autoComplete={autoComplete}
                inputMode={inputMode}
                maxLength={maxLength}
                aria-invalid={!!error}
                aria-describedby={error ? `${name}-error` : undefined}
                onChange={() => onEdit(name)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 ${
                    error ? 'border-rose-400' : 'border-slate-300'
                }`}
            />
            {error && (
                <p id={`${name}-error`} className="mt-1 text-xs text-rose-700">
                    {error}
                </p>
            )}
        </div>
    );
}
