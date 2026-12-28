import { JsonLd } from "@/components/site/json-ld";
import { RateCalculator } from "@/components/site/rate-calculator";
import { rateTrialHref } from "@/lib/site/content";
import { SITE_URL, pageMetadata } from "@/lib/site/seo";

const path = "/hourly-rate-calculator";
const title = "Hourly rate calculator for South African trades | Fieldio";
const description =
    "Work out what to charge per hour and for a call-out as a plumber, electrician or other trade in South Africa. Free, in rand, with no sign-up.";

export const metadata = pageMetadata({ title, description, path });

const notes = [
    {
        q: "Why charge more than a wage per hour?",
        a: "You can't charge for every hour you work. Quoting, buying parts, admin, leave and public holidays still cost you money, so the hours you do charge for have to cover them.",
    },
    {
        q: "How do you work out a call-out fee?",
        a: "We take your hourly rate and multiply it by the driving time plus any time on site you include. Fuel isn't added again, because it's already in your monthly van costs.",
    },
    { q: "Does the rate include materials?", a: "No, this is labour only. Charge for parts and materials separately, with your own markup." },
    {
        q: "What if my rate is higher than other firms in my area?",
        a: "Check your charged hours first, because a small change there moves the rate a lot. If the figures are right, going lower means less profit, and below the break-even rate you lose money.",
    },
];

const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "Hourly rate calculator for South African trades",
    url: `${SITE_URL}${path}`,
    description,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: "en-ZA",
    offers: { "@type": "Offer", price: 0, priceCurrency: "ZAR" },
    publisher: { "@type": "Organization", name: "Fieldio", url: SITE_URL },
};

export default function HourlyRateCalculatorPage() {
    return (
        <div className="mx-auto w-full max-w-[84rem] px-5 py-14 sm:px-8 lg:py-20">
            <JsonLd data={jsonLd} />

            <h1 className="text-balance max-w-[16ch] text-[clamp(2.25rem,6vw,4.6rem)] font-[720] leading-[0.98] tracking-[-0.03em]">
                What should you charge per hour?
            </h1>
            <p className="text-pretty mt-5 max-w-[52ch] text-[clamp(1.1rem,1.5vw,1.3rem)] leading-normal text-ink-soft">
                A free calculator for plumbers, electricians and other trades. Enter your costs in rand to get your hourly rate and call-out fee. No{" "}
                <span className="whitespace-nowrap">sign-up</span>, and your figures stay on your device.
            </p>

            <div className="mt-12 lg:mt-16">
                <RateCalculator pageUrl={`${SITE_URL}${path}`} trialHref={rateTrialHref} />
            </div>

            <section
                aria-labelledby="method"
                className="mt-20 border-t border-line pt-12 lg:mt-28 lg:grid lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-16 lg:pt-16"
            >
                <h2 id="method" className="text-balance text-[clamp(1.75rem,3.2vw,2.6rem)] font-[680] leading-[1.06] tracking-[-0.02em]">
                    How the rate is worked out
                </h2>
                <div className="mt-8 lg:mt-0">
                    <ol className="flex max-w-[60ch] list-decimal flex-col gap-3 pl-5 text-lg leading-relaxed text-ink-soft marker:font-semibold marker:text-ink">
                        <li>Add up a year of pay, wages, vans and running costs.</li>
                        <li>Divide by the hours you can charge for in a year. That is your break-even rate.</li>
                        <li>Add your profit margin, then round up to the next R5.</li>
                    </ol>
                    <dl className="mt-10 flex max-w-[60ch] flex-col gap-7">
                        {notes.map((n) => (
                            <div key={n.q}>
                                <dt className="text-lg font-semibold">{n.q}</dt>
                                <dd className="mt-1.5 leading-relaxed text-ink-soft">{n.a}</dd>
                            </div>
                        ))}
                    </dl>
                    <p className="mt-10 max-w-[60ch] text-[0.95rem] leading-relaxed text-mute">
                        This is a guide based on the figures you enter, not financial or tax advice. Check big decisions with your accountant.
                    </p>
                </div>
            </section>
        </div>
    );
}
