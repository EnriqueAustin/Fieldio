import { Check, ChevronDown, CloudOff, EyeOff, Lock, MapPin, Plus, Timer } from "lucide-react";
import { HomeEffects } from "@/components/site/home-effects";
import { JsonLd } from "@/components/site/json-ld";
import { OfficeTabs } from "@/components/site/office-tabs";
import { Phone, Screenshot } from "@/components/site/screenshot";
import { WhatsAppButton } from "@/components/site/whatsapp-button";
import { faqs, featureGroups, foundingHref, meta, plans, whatsapp } from "@/lib/site/content";
import { SITE_URL, pageMetadata } from "@/lib/site/seo";

export const metadata = pageMetadata({ ...meta, path: "/" });

const steps = [
    {
        title: "Booked",
        body: "The office logs the call, or the customer books on your online booking page.",
        name: "phone-office-jobs-list",
        alt: "Jobs list on a phone with status filters and a burst pipe repair marked urgent.",
    },
    {
        title: "Scheduled",
        body: "Drag the job onto a tech's day. It shows up in their week on their phone.",
        name: "phone-tech-week-schedule",
        alt: "A technician's week schedule with today's jobs listed by time.",
    },
    {
        title: "On the way",
        body: "One tap opens Google Maps or Waze. Another opens a WhatsApp chat with the customer. The status they tap runs the job clock.",
        name: "phone-tech-today",
        alt: "Today screen showing the next job with Navigate, Waze, Call and WhatsApp buttons.",
    },
    {
        title: "On site",
        body: "The office's checklist is on the job. Required items must be ticked before the job can close.",
        name: "phone-tech-checklist",
        alt: "Service checklist with three of seven items ticked.",
    },
    {
        title: "Photos and notes",
        body: "Before and after photos with captions, markup, notes and voice dictation, all kept on the job.",
        name: "phone-tech-photos",
        alt: "Job photos screen with before and after tabs and a take photo button.",
    },
    {
        title: "Parts and labour",
        body: "Your tech adds parts and labour from the price book. They see quantities, never your prices.",
        name: "phone-tech-line-items",
        alt: "Line items on the technician app showing parts and quantities with no prices.",
    },
    {
        title: "Signed off",
        body: "The customer signs on the phone before the job is marked done.",
        name: "phone-tech-customer-signature",
        alt: "Customer signature captured on the phone.",
    },
    {
        title: "Invoiced",
        body: "The office emails a VAT invoice with a PayFast or Stripe pay link.",
        name: "phone-office-invoice-detail",
        alt: "Paid tax invoice of R5 209,50 on a phone.",
    },
];

const formsAlt =
    "Forms and compliance list on the technician app: Plumbing Certificate of Compliance (PIRB CoC), geyser inspection report, job completion report and site safety assessment.";

const rand = (n: number) => `R${n.toString().replace(/\B(?=(\d{3})+$)/g, ",")}`;

const home = `${SITE_URL}/`;
const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
        {
            "@type": "Organization",
            "@id": home + "#organization",
            name: "Fieldio",
            url: home,
            logo: `${home}icons/icon-512.png`,
            contactPoint: { "@type": "ContactPoint", contactType: "sales", telephone: "+27738595637", areaServed: "ZA" },
        },
        { "@type": "WebSite", "@id": home + "#website", name: "Fieldio", url: home, inLanguage: "en-ZA", publisher: { "@id": home + "#organization" } },
        {
            "@type": "SoftwareApplication",
            name: "Fieldio",
            url: home,
            description: meta.description,
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            image: `${home}site/og.png`,
            publisher: { "@id": home + "#organization" },
            offers: plans.map((p) => ({
                "@type": "Offer",
                name: p.name,
                description: p.users,
                price: p.price,
                priceCurrency: "ZAR",
                priceSpecification: { "@type": "UnitPriceSpecification", price: p.price, priceCurrency: "ZAR", unitCode: "MON" },
            })),
        },
        {
            "@type": "FAQPage",
            mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
        },
    ],
};

export default function HomePage() {
    return (
        <>
            <JsonLd data={jsonLd} />
            <HomeEffects />

            <section id="top" className="mx-auto max-w-[84rem] px-5 pb-12 pt-10 sm:px-8 lg:pb-24 lg:pt-14">
                <h1 className="text-balance text-[clamp(2.25rem,7.4vw,6rem)] font-[720] leading-[0.97] tracking-[-0.032em]">
                    Job management for{" "}
                    <span className="lg:block">
                        <span className="min-[340px]:whitespace-nowrap">South African</span> trades
                    </span>
                </h1>
                <div className="mt-8 grid gap-8 lg:mt-12 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-7 xl:grid-cols-[minmax(0,1fr)_24rem]">
                    <div className="flex flex-col gap-7 lg:col-start-1 lg:row-start-1">
                        <p className="text-pretty max-w-[40ch] text-[clamp(1.125rem,1.6vw,1.5rem)] leading-normal text-ink-soft">
                            Software for plumbers, electricians and other trades: quotes, scheduling, plumbing CoCs and VAT invoices in rand. Your techs get a
                            phone app that keeps their jobs on hand when the signal drops.
                        </p>
                        <div className="flex flex-col items-start gap-3">
                            <WhatsAppButton />
                            <p className="text-[0.95rem] text-mute">
                                14 days free. We set it up with you on WhatsApp, <span className="whitespace-nowrap tabular-nums">073 859 5637</span>.
                            </p>
                        </div>
                    </div>
                    <div className="mx-auto w-full max-w-[19rem] sm:max-w-[21rem] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-w-none">
                        <Phone
                            name="phone-tech-today"
                            alt="Fieldio technician app: Sipho's next job, a bathroom renovation in Randburg, with Navigate, Waze, Call and WhatsApp buttons."
                            eager
                            sizes="(min-width: 1280px) 24rem, (min-width: 1024px) 22rem, 80vw"
                        />
                    </div>
                    <p className="max-w-[40ch] self-start rounded-2xl bg-copper-wash px-4 py-3 text-[0.98rem] leading-snug text-ink lg:col-start-1 lg:row-start-2">
                        <strong className="font-semibold text-copper-deep">Founding offer:</strong> the first 10 firms get Team at{" "}
                        <span className="tabular-nums">R499</span> a month for the first 12 months, then <span className="tabular-nums">R749</span> for as long
                        as they stay.{" "}
                        <a href="#pricing" className="font-semibold underline decoration-copper/50 underline-offset-4 hover:decoration-copper">
                            See plans
                        </a>
                    </p>
                </div>
            </section>

            <section id="how" aria-labelledby="how-title" className="border-t border-line bg-white">
                <div className="mx-auto max-w-[84rem] px-5 py-16 sm:px-8 lg:py-28">
                    <div className="max-w-[40rem]">
                        <h2 id="how-title" className="text-balance text-[clamp(2rem,4.2vw,3.6rem)] font-[680] leading-[1.03] tracking-[-0.025em]">
                            One job, from booked to invoiced
                        </h2>
                        <p className="mt-4 text-lg leading-relaxed text-ink-soft">
                            Follow a job through Fieldio. The office and the tech work on the same record, so nothing is retyped.
                        </p>
                    </div>

                    <div className="mt-12 lg:mt-20 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-20 xl:grid-cols-[minmax(0,1fr)_24rem]">
                        <ol className="relative pl-12 lg:pb-[22vh] lg:pl-14">
                            <span aria-hidden="true" className="absolute bottom-10 left-[15px] top-10 w-0.5 bg-line lg:bottom-[34vh]"></span>
                            {steps.map((s, i) => (
                                <li key={s.title} data-step={i} className="group relative py-6 lg:flex lg:min-h-[44vh] lg:items-center lg:py-0">
                                    <span
                                        aria-hidden="true"
                                        className="absolute -left-12 top-6 grid size-8 place-items-center rounded-full border-2 border-brand bg-white text-sm font-semibold text-brand tabular-nums transition-colors duration-300 motion-reduce:transition-none lg:-left-14 lg:top-1/2 lg:-translate-y-1/2 lg:border-line lg:text-mute lg:group-data-[active]:border-brand lg:group-data-[active]:bg-brand lg:group-data-[active]:text-white"
                                    >
                                        {i + 1}
                                    </span>
                                    <div className="grid items-start gap-5 sm:grid-cols-[minmax(0,1fr)_8.5rem] lg:block lg:max-w-[32rem]">
                                        <div>
                                            <h3 className="text-[clamp(1.375rem,2.6vw,2.4rem)] font-[680] leading-tight tracking-[-0.02em] transition-colors duration-300 motion-reduce:transition-none lg:text-mute lg:group-data-[active]:text-ink">
                                                {s.title}
                                            </h3>
                                            <p className="mt-2 text-[1.0625rem] leading-relaxed text-ink-soft lg:mt-3 lg:text-lg">{s.body}</p>
                                        </div>
                                        <div className="lg:hidden">
                                            <Phone
                                                name={s.name}
                                                alt={s.alt}
                                                compact
                                                className="max-w-[15rem] sm:max-w-none"
                                                sizes="(min-width: 640px) 8.5rem, 15rem"
                                            />
                                        </div>
                                    </div>
                                </li>
                            ))}
                        </ol>
                        <div className="hidden lg:block">
                            <div className="sticky top-[max(2rem,calc(50svh-26rem))]">
                                <div className="relative mx-auto w-[min(100%,calc((100svh-6rem)*0.4621))] rounded-frame bg-ink p-2.5 shadow-[0_30px_60px_-30px_rgb(15_23_42/0.45)]">
                                    <div className="relative aspect-[1170/2532] overflow-hidden rounded-frame-inner bg-white">
                                        {steps.map((s, i) => (
                                            <Screenshot
                                                key={s.name}
                                                name={s.name}
                                                alt={s.alt}
                                                data-screen={i}
                                                sizes="24rem"
                                                className="absolute inset-0 h-full w-full object-cover object-top opacity-0 transition-opacity duration-500 data-[active]:opacity-100 motion-reduce:transition-none"
                                                aria-hidden={i === 0 ? undefined : "true"}
                                            />
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <section aria-labelledby="office-title" className="bg-ink text-white">
                <div className="mx-auto max-w-[84rem] px-5 py-16 sm:px-8 lg:py-28">
                    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-end">
                        <h2 id="office-title" className="text-balance text-[clamp(2rem,4.2vw,3.6rem)] font-[680] leading-[1.03] tracking-[-0.025em]">
                            The office sees every van, every job, every day
                        </h2>
                        <p className="max-w-[46ch] text-lg leading-relaxed text-white/75 lg:justify-self-end">
                            Plan the day on a big screen. Live locations show when your techs share them, and job status updates as they tap through the day.
                        </p>
                    </div>
                    <div className="mt-12">
                        <OfficeTabs />
                    </div>
                </div>
            </section>

            <section aria-labelledby="van-title" className="mx-auto max-w-[84rem] px-5 py-16 sm:px-8 lg:py-28">
                <div className="grid gap-14 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:items-center lg:gap-20">
                    <div>
                        <h2 id="van-title" className="text-balance text-[clamp(2rem,4.2vw,3.6rem)] font-[680] leading-[1.03] tracking-[-0.025em]">
                            Your techs get the job, not the paperwork
                        </h2>
                        <ul className="mt-10 grid gap-8 sm:grid-cols-2">
                            <li className="flex gap-4">
                                <Timer aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-brand" />
                                <div>
                                    <h3 className="text-lg font-semibold">No timesheets</h3>
                                    <p className="mt-1.5 leading-relaxed text-ink-soft">
                                        Assigned, on the way, on site, done. The status a tech taps runs the job clock.
                                    </p>
                                </div>
                            </li>
                            <li className="flex gap-4">
                                <EyeOff aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-brand" />
                                <div>
                                    <h3 className="text-lg font-semibold">Prices stay private</h3>
                                    <p className="mt-1.5 leading-relaxed text-ink-soft">
                                        Techs add parts and labour from your price book. They see items and quantities only, never prices or costs.
                                    </p>
                                </div>
                            </li>
                            <li className="flex gap-4">
                                <CloudOff aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-brand" />
                                <div>
                                    <h3 className="text-lg font-semibold">Patchy signal is fine</h3>
                                    <p className="mt-1.5 leading-relaxed text-ink-soft">
                                        Loaded jobs stay on the phone. Actions wait and go through when the connection comes back.
                                    </p>
                                </div>
                            </li>
                            <li className="flex gap-4">
                                <MapPin aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-brand" />
                                <div>
                                    <h3 className="text-lg font-semibold">Today's route</h3>
                                    <p className="mt-1.5 leading-relaxed text-ink-soft">
                                        The next job first, then the day's stops with driving time, and the week ahead.
                                    </p>
                                </div>
                            </li>
                        </ul>
                    </div>
                    <div className="hidden grid-cols-2 items-start gap-4 sm:grid sm:gap-6">
                        <Phone
                            name="phone-tech-job-card"
                            alt="Job card for a bathroom renovation with status progress and contact buttons."
                            sizes="(min-width: 1024px) 18vw, 45vw"
                        />
                        <Phone
                            name="phone-tech-line-items"
                            alt="Line items added by a technician: labour, copper pipe and PVC drain pipe, quantities only."
                            className="mt-16"
                            sizes="(min-width: 1024px) 18vw, 45vw"
                        />
                    </div>
                </div>
            </section>

            <section aria-labelledby="coc-title" className="bg-copper-wash">
                <div className="mx-auto grid max-w-[84rem] gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-20 lg:py-28">
                    <div className="order-2 lg:order-1">
                        <Phone name="phone-tech-forms-coc" alt={formsAlt} className="mx-auto max-w-[19rem] sm:hidden" sizes="19rem" />
                        <div className="hidden overflow-hidden rounded-3xl bg-white shadow-[0_24px_50px_-30px_rgb(154_85_38/0.5)] ring-1 ring-copper/20 sm:block">
                            <div className="aspect-[5/4] overflow-hidden">
                                <Screenshot
                                    name="phone-tech-forms-coc"
                                    alt={formsAlt}
                                    sizes="(min-width: 1024px) 40vw, 100vw"
                                    className="h-auto w-full -translate-y-[8%] scale-[1.06] origin-top"
                                />
                            </div>
                        </div>
                    </div>
                    <div className="order-1 lg:order-2">
                        <h2 id="coc-title" className="text-balance text-[clamp(2rem,4.2vw,3.6rem)] font-[680] leading-[1.03] tracking-[-0.025em]">
                            Plumbing CoCs filled in on site, kept with the job
                        </h2>
                        <p className="mt-5 max-w-[48ch] text-lg leading-relaxed text-ink-soft">
                            Fieldio includes a digital Plumbing Certificate of Compliance (PIRB CoC), plus geyser inspection, job completion and site safety
                            forms. For other trades, the checklists, job completion and site safety forms work the same way.
                        </p>
                        <p className="mt-6 flex max-w-[48ch] gap-3 text-lg leading-relaxed">
                            <Lock aria-hidden="true" className="mt-1 size-5 shrink-0 text-copper-deep" />
                            <span>
                                <strong className="font-semibold">Only the people you allow can issue a CoC.</strong>
                            </span>
                        </p>
                    </div>
                </div>
            </section>

            <section aria-labelledby="paid-title" className="mx-auto max-w-[84rem] px-5 py-16 sm:px-8 lg:py-28">
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-end">
                    <h2 id="paid-title" className="text-balance text-[clamp(2rem,4.2vw,3.6rem)] font-[680] leading-[1.03] tracking-[-0.025em]">
                        Quotes out, invoices out, money in
                    </h2>
                    <p className="max-w-[46ch] text-lg leading-relaxed text-ink-soft lg:justify-self-end">
                        Everything is in rand with 15% VAT, and finished jobs wait in a queue, ready to invoice.
                    </p>
                </div>
                <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,8fr)_minmax(0,3fr)] lg:gap-12">
                    <figure className="relative flex flex-col gap-4 self-start">
                        <div className="overflow-hidden rounded-xl bg-white ring-1 ring-line sm:rounded-2xl">
                            <Screenshot
                                name="desktop-invoices-aged-debtors"
                                alt="Invoices screen with aged debtors totals by age bracket."
                                sizes="(min-width: 1024px) 66vw, 100vw"
                                className="block h-auto w-full"
                            />
                        </div>
                        <figcaption className="text-[0.95rem] text-mute">
                            Aged debtors, overdue reminders, statements and credit notes, on one screen.
                        </figcaption>
                        <a
                            href="/site/desktop-invoices-aged-debtors-2400.webp"
                            target="_blank"
                            rel="noopener"
                            className="inline-flex min-h-11 items-center self-start font-semibold underline decoration-ink/40 underline-offset-4 after:absolute after:inset-0 sm:hidden"
                        >
                            Open full size
                        </a>
                    </figure>
                    <div className="grid gap-8 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] lg:grid-cols-1">
                        <Phone name="phone-office-quote-detail" alt="Approved quote for R21 030,00 with line items." className="max-w-[14rem]" sizes="14rem" />
                        <ul className="flex flex-col gap-4 text-[1.0625rem] leading-relaxed text-ink-soft">
                            <li>
                                <strong className="font-semibold text-ink">Quotes</strong> from the price book, with good, better and best options and deposits.
                            </li>
                            <li>
                                <strong className="font-semibold text-ink">Tax invoices</strong> as PDFs, emailed with a PayFast or Stripe pay link.
                            </li>
                            <li>
                                <strong className="font-semibold text-ink">Sage-ready exports</strong> with a reconciliation report.
                            </li>
                        </ul>
                    </div>
                </div>
            </section>

            <section aria-labelledby="all-title" className="border-y border-line bg-white">
                <div className="mx-auto max-w-[84rem] px-5 py-16 sm:px-8 lg:py-24">
                    <h2 id="all-title" className="text-[clamp(1.6rem,2.8vw,2.4rem)] font-[680] leading-tight tracking-[-0.02em]">
                        Also in Fieldio
                    </h2>
                    <div className="mt-10 grid gap-x-10 gap-y-12 sm:grid-cols-2 xl:grid-cols-4">
                        {featureGroups.map((g) => (
                            <details key={g.title} data-feature-group open className="group/f">
                                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 border-b border-ink pb-3 text-lg font-semibold md:pointer-events-none [&::-webkit-details-marker]:hidden">
                                    <h3>{g.title}</h3>
                                    <ChevronDown
                                        aria-hidden="true"
                                        className="size-5 text-brand transition-transform group-open/f:rotate-180 motion-reduce:transition-none md:hidden"
                                    />
                                </summary>
                                <ul className="mt-4 flex flex-col gap-3 text-[0.98rem] leading-snug text-ink-soft">
                                    {g.items.map((item) => (
                                        <li key={item} className="flex gap-2.5">
                                            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
                                            {item}
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        ))}
                    </div>
                </div>
            </section>

            <section id="pricing" aria-labelledby="pricing-title" className="mx-auto max-w-[84rem] scroll-mt-6 px-5 py-16 sm:px-8 lg:py-28">
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-end">
                    <h2 id="pricing-title" className="text-balance text-[clamp(2rem,4.2vw,3.6rem)] font-[680] leading-[1.03] tracking-[-0.025em]">
                        One flat price for your business
                    </h2>
                    <p className="max-w-[46ch] text-lg leading-relaxed text-ink-soft lg:justify-self-end">
                        Not per user. Pick the plan that covers the people who log in.
                    </p>
                </div>

                <div className="mt-12 grid gap-4 md:grid-cols-3">
                    {plans.map((p) => {
                        const featured = "founding" in p;
                        return (
                            <div
                                key={p.name}
                                className={`flex min-w-0 flex-col rounded-3xl p-6 sm:p-8 ${featured ? "bg-ink text-white" : "bg-white ring-1 ring-line"}`}
                            >
                                <h3 className="text-xl font-semibold">{p.name}</h3>
                                <p className={`mt-1 ${featured ? "text-white/70" : "text-mute"}`}>{p.users}</p>
                                <p className="mt-8 flex flex-wrap items-baseline gap-x-1.5">
                                    <span className="tabular-nums text-[2.8rem] font-[720] leading-none tracking-[-0.02em]">{rand(p.price)}</span>
                                    <span className={featured ? "text-white/70" : "text-mute"}>per month</span>
                                </p>
                                <p className={`mt-5 leading-relaxed ${featured ? "text-white/80" : "text-ink-soft"}`}>{p.fit}</p>
                                {"founding" in p && (
                                    <p className="mt-6 rounded-2xl bg-copper-deep px-4 py-3.5 leading-snug text-white">
                                        <strong className="font-semibold">Founding offer:</strong> the first 10 firms get Team at{" "}
                                        <span className="tabular-nums font-semibold">{rand(p.founding)}</span> a month for the first 12 months, then{" "}
                                        <span className="tabular-nums font-semibold">R749</span> for as long as they stay.
                                        <a
                                            href={foundingHref}
                                            target="_blank"
                                            rel="noopener"
                                            className="mt-2 inline-flex min-h-11 items-center font-semibold underline decoration-white/60 underline-offset-4 hover:decoration-white"
                                        >
                                            Ask for the founding offer
                                        </a>
                                    </p>
                                )}
                            </div>
                        );
                    })}
                </div>
                <div className="mt-10 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-6">
                    <WhatsAppButton />
                    <p className="text-[0.95rem] text-mute">Every plan starts with 14 days free.</p>
                </div>
            </section>

            <section aria-label="Free tools" className="bg-copper-wash">
                <div className="mx-auto grid max-w-[84rem] gap-12 px-5 py-14 sm:px-8 md:grid-cols-2 lg:gap-20 lg:py-20">
                    <div className="flex flex-col items-start">
                        <h2 className="text-balance text-[clamp(1.6rem,2.8vw,2.4rem)] font-[680] leading-tight tracking-[-0.02em]">
                            Need to send a quote today?
                        </h2>
                        <p className="mt-3 max-w-[46ch] grow text-lg leading-relaxed text-ink-soft">
                            Fill in the job and get a PDF quote to send to your customer. It's free, with no sign-up.
                        </p>
                        <a
                            href="/free-quote-maker"
                            className="mt-6 inline-flex min-h-13 items-center rounded-full bg-ink px-6 text-[1.05rem] font-semibold text-white transition-colors hover:bg-ink-soft"
                        >
                            Make a free quote
                        </a>
                    </div>
                    <div className="flex flex-col items-start">
                        <h2 className="text-balance text-[clamp(1.6rem,2.8vw,2.4rem)] font-[680] leading-tight tracking-[-0.02em]">
                            Not sure what to charge per hour?
                        </h2>
                        <p className="mt-3 max-w-[46ch] grow text-lg leading-relaxed text-ink-soft">
                            Enter your costs and get an hourly rate and call-out fee in rand. It's free, with no sign-up.
                        </p>
                        <a
                            href="/hourly-rate-calculator"
                            className="mt-6 inline-flex min-h-13 items-center rounded-full bg-ink px-6 text-[1.05rem] font-semibold text-white transition-colors hover:bg-ink-soft"
                        >
                            Work out your rate
                        </a>
                    </div>
                </div>
            </section>

            <section id="questions" aria-labelledby="faq-title" className="border-t border-line bg-white">
                <div className="mx-auto grid max-w-[84rem] gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-20 lg:py-28">
                    <h2 id="faq-title" className="text-[clamp(2rem,4.2vw,3.6rem)] font-[680] leading-[1.03] tracking-[-0.025em]">
                        Questions
                    </h2>
                    <div className="border-t border-line">
                        {faqs.map((f) => (
                            <details key={f.q} className="group/q border-b border-line">
                                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                                    {f.q}
                                    <Plus
                                        aria-hidden="true"
                                        className="size-5 shrink-0 text-brand transition-transform duration-200 group-open/q:rotate-45 motion-reduce:transition-none"
                                    />
                                </summary>
                                <p className="max-w-[62ch] pb-6 text-[1.05rem] leading-relaxed text-ink-soft">{f.a}</p>
                            </details>
                        ))}
                    </div>
                </div>
            </section>

            <section id="start" aria-labelledby="close-title" className="bg-brand text-white">
                <div className="mx-auto flex max-w-[84rem] flex-col gap-8 px-5 py-20 sm:px-8 lg:flex-row lg:items-end lg:justify-between lg:py-28">
                    <div>
                        <h2 id="close-title" className="text-balance text-[clamp(2.2rem,5.6vw,5rem)] font-[720] leading-[1] tracking-[-0.03em]">
                            Try it on next week's jobs
                        </h2>
                        <p className="mt-5 max-w-[44ch] text-lg leading-relaxed text-white">
                            WhatsApp us on{" "}
                            <a
                                href={whatsapp.href}
                                target="_blank"
                                rel="noopener"
                                className="font-semibold text-white underline decoration-white/50 underline-offset-4 hover:decoration-white tabular-nums"
                            >
                                {whatsapp.display}
                            </a>
                            . We'll set up your company with you, and you get 14 days free.
                        </p>
                    </div>
                    <WhatsAppButton variant="light" className="self-start lg:self-auto" />
                </div>
            </section>

            <div
                data-sticky-cta
                className="fixed inset-x-0 bottom-0 z-40 translate-y-full border-t border-line bg-white/95 px-4 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2 backdrop-blur transition-transform duration-300 motion-reduce:transition-none data-[show]:translate-y-0 lg:hidden"
                aria-hidden="true"
            >
                <WhatsAppButton className="w-full" tabIndex={-1} />
            </div>
        </>
    );
}
