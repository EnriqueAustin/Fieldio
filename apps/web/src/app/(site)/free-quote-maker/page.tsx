import { JsonLd } from "@/components/site/json-ld";
import { QuoteMaker } from "@/components/site/quote-maker";
import { quoteTrialHref } from "@/lib/site/content";
import { SITE_URL, pageMetadata } from "@/lib/site/seo";

const path = "/free-quote-maker";
const title = "Free quote maker for South African trades | Fieldio";
const description =
    "Make a quote in rand and download it as a PDF or send it on WhatsApp. For plumbers, electricians and other trades. Free, with optional VAT and no sign-up.";

export const metadata = pageMetadata({ title, description, path });

const notes = [
    {
        q: "What should a quote include?",
        a: "Your business name and contact details, the customer and address, each item with its price, the total, and how long the price holds. Say what isn't included too, such as tiling or making good a wall.",
    },
    {
        q: "Do I add VAT?",
        a: "Only if you're registered for VAT. Tick the box and enter your prices without VAT, and we add 15% at the end. If you aren't registered, leave it off.",
    },
    {
        q: "How much deposit should I ask for?",
        a: "That's up to you. Many trades ask for enough to cover the materials before they buy them. Enter a percentage and the quote shows the amount in rand.",
    },
    {
        q: "Where are my quotes saved?",
        a: "The quote you're working on is saved in this browser, on this device, and never sent to us. Only the latest one is kept, so download each PDF you want to keep. On a shared computer, use “Delete my details” when you're done.",
    },
];

const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "Free quote maker for South African trades",
    url: `${SITE_URL}${path}`,
    description,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: "en-ZA",
    offers: { "@type": "Offer", price: 0, priceCurrency: "ZAR" },
    publisher: { "@type": "Organization", name: "Fieldio", url: SITE_URL },
};

export default function FreeQuoteMakerPage() {
    return (
        <div className="mx-auto w-full max-w-[84rem] px-5 py-14 sm:px-8 lg:py-20">
            <JsonLd data={jsonLd} />

            <h1 className="text-balance max-w-[16ch] text-[clamp(2.25rem,6vw,4.6rem)] font-[720] leading-[0.98] tracking-[-0.03em]">
                Make a free quote for your next job
            </h1>
            <p className="text-pretty mt-5 max-w-[52ch] text-[clamp(1.1rem,1.5vw,1.3rem)] leading-normal text-ink-soft">
                For plumbers, electricians and other trades. Fill in the job, then download a PDF or send the quote on WhatsApp. No{" "}
                <span className="whitespace-nowrap">sign-up</span>, and your details stay on your device.
            </p>

            <div className="mt-12 lg:mt-16">
                <QuoteMaker />
            </div>

            <section
                aria-labelledby="questions"
                className="mt-20 border-t border-line pt-12 lg:mt-28 lg:grid lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-16 lg:pt-16"
            >
                <h2 id="questions" className="text-balance text-[clamp(1.75rem,3.2vw,2.6rem)] font-[680] leading-[1.06] tracking-[-0.02em]">
                    Before you send it
                </h2>
                <div className="mt-8 lg:mt-0">
                    <dl className="flex max-w-[60ch] flex-col gap-7">
                        {notes.map((n) => (
                            <div key={n.q}>
                                <dt className="text-lg font-semibold">{n.q}</dt>
                                <dd className="mt-1.5 leading-relaxed text-ink-soft">{n.a}</dd>
                            </div>
                        ))}
                    </dl>
                    <p className="mt-10 max-w-[60ch] text-lg leading-relaxed">
                        With Fieldio you quote from a saved price book, see when the customer opens it, and turn it into a job.{" "}
                        <a
                            href={quoteTrialHref}
                            target="_blank"
                            rel="noopener"
                            className="font-semibold underline decoration-ink/40 underline-offset-4 hover:decoration-ink"
                        >
                            Try it free for 30 days
                        </a>
                    </p>
                    <p className="mt-5 text-lg">
                        Not sure what to charge for labour?{" "}
                        <a href="/hourly-rate-calculator" className="font-semibold underline decoration-ink/40 underline-offset-4 hover:decoration-ink">
                            Work out your hourly rate
                        </a>
                    </p>
                </div>
            </section>
        </div>
    );
}
