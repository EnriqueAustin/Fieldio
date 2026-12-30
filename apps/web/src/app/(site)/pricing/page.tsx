import type { Faq } from "@/lib/site/content";
import { plans } from "@/lib/site/content";
import { SITE_URL, pageMetadata } from "@/lib/site/seo";
import { CostCalculator } from "@/components/site/cost-calculator";
import { JsonLd } from "@/components/site/json-ld";
import { PricingCards } from "@/components/site/pricing-cards";
import { CheckList, ClosingCta, FaqSection, MoreLink, TrialActions, h1Class, h2Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Pricing: from R349 a month, not per user | Fieldio",
    description: "One flat monthly price for your business. Solo R349, Team R999 for up to 5 users, Crew R2,499 for up to 15. Every feature included. 30 days free.",
    path: "/pricing",
});

const included = [
    "Dispatch board and Today board",
    "Technician app that copes with weak signal",
    "Quotes, invoices, statements and credit notes",
    "CoC records, register and your own forms",
    "Customer portal and booking page",
    "Stock, suppliers and purchase orders",
    "Job costing, reports and Sage-ready exports",
    "Setup with you on WhatsApp",
];

const faqs: Faq[] = [
    { q: "Who counts as a user?", a: "Anyone with a login: you, your office staff, your techs and your bookkeeper. Customers who use the portal or booking page don't count. When someone leaves, deactivate them and their place opens up." },
    { q: "Which plan is the trial on?", a: "The trial runs on Team, with up to 5 users, for 30 days. Choose your plan when it ends." },
    { q: "What happens when the trial ends?", a: "If you carry on, you pay the monthly price for your plan. If you don't, your account becomes read-only. You can still sign in, see your records and export them, and nothing is deleted." },
    { q: "Can I change plans?", a: "Yes. WhatsApp us when your team grows or shrinks and we'll move you." },
    { q: "Are there costs outside Fieldio?", a: "If you take payments online, PayFast or Stripe charge you their own fees." },
    { q: "What if I have more than 15 users?", a: "WhatsApp us with your numbers. There is no standard plan above 15 users yet." },
];

export default function PricingPage() {
    return (
        <>
            <JsonLd
                data={{
                    "@context": "https://schema.org",
                    "@type": "Product",
                    name: "Fieldio",
                    description: "Job management software for South African trades",
                    url: `${SITE_URL}/pricing`,
                    image: `${SITE_URL}/site/og.png`,
                    brand: { "@type": "Brand", name: "Fieldio" },
                    offers: plans.map((p) => ({ "@type": "Offer", name: p.name, description: p.users, price: p.price, priceCurrency: "ZAR" })),
                }}
            />
            <section className={`${wrap} py-12 lg:py-20`}>
                <h1 className={`${h1Class} max-w-[18ch]`}>One flat price, whoever logs in</h1>
                <p className="text-pretty mt-6 max-w-[54ch] text-xl leading-normal text-ink-soft">
                    You pay for the business, not for each person. Every plan has every feature. The only difference is how many people can log in.
                </p>
                <h2 className="sr-only">Plans</h2>
                <div className="mt-12">
                    <PricingCards />
                </div>
                <div className="mt-10">
                    <TrialActions />
                </div>
            </section>

            <section aria-labelledby="included-title" className="border-y border-line bg-white">
                <div className={`${wrap} grid gap-10 py-16 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-20 lg:py-24`}>
                    <div>
                        <h2 id="included-title" className={h2Class}>
                            In every plan
                        </h2>
                        <div className="mt-4">
                            <MoreLink href="/features">See all features</MoreLink>
                        </div>
                    </div>
                    <CheckList items={included} className="text-lg sm:grid sm:grid-cols-2 sm:gap-x-10 sm:gap-y-4" />
                </div>
            </section>

            <section aria-labelledby="cost-title" className={`${wrap} grid gap-10 py-16 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-20 lg:py-24`}>
                <div>
                    <h2 id="cost-title" className={h2Class}>
                        What would your team pay?
                    </h2>
                    <p className="mt-5 max-w-[44ch] text-lg leading-relaxed text-ink-soft">
                        Most job software charges for each user, so every new hire adds to the bill. Move the slider to see where a flat price helps, and where
                        it doesn't.
                    </p>
                    <div className="mt-4">
                        <MoreLink href="/compare">Compare more than price</MoreLink>
                    </div>
                </div>
                <CostCalculator />
            </section>

            <FaqSection faqs={faqs} title="Questions about price" />
            <ClosingCta />
        </>
    );
}
