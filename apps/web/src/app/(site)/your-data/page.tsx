import type { Faq } from "@/lib/site/content";
import { pageMetadata } from "@/lib/site/seo";
import { ClosingCta, FaqSection, MoreLink, h1Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Your data, security and POPIA | Fieldio",
    description: "Who can see what in Fieldio, how sign-in is protected, what happens to your records if you leave, and how POPIA applies to your customers' details.",
    path: "/your-data",
});

const points = [
    { title: "Your records are yours", body: "You can export customers, invoices, receipts, expenses, hours and the CoC register whenever you like. If you stop paying, your account becomes read-only. It isn't deleted." },
    { title: "People see what their job needs", body: "Each person has a role: owner, dispatcher, office, sales, accountant or technician. Techs never see prices or costs, and only the office and owner can open the CoC register." },
    { title: "Sign-in is protected", body: "You can turn on two-step sign-in for your own account. A tech's PIN locks for 15 minutes after five wrong tries, and choosing a new PIN signs the old phone out." },
    { title: "Location is for the job", body: "A tech's location is used for dispatch and for the customer's on-the-way link, and only when the tech shares it." },
    { title: "Card numbers stay with the payment provider", body: "PayFast and Stripe handle card payments. Fieldio does not store full card numbers." },
    { title: "Customer links can be cancelled", body: "Quotes and invoices open from a private link. If it goes to the wrong person, cancel it and send a new one." },
];

const faqs: Faq[] = [
    { q: "Who is responsible for my customers' information under POPIA?", a: "Your business is the responsible party, because you decide why you collect it. Fieldio is your operator, which means we process it for you and on your instructions." },
    { q: "A customer wants a copy of what we hold about them. What do I do?", a: "Open the customer and export their record. It downloads as one file." },
    { q: "How do customers stop messages?", a: "They can reply STOP to an SMS or switch messages off in their portal. Fieldio then stops sending to them." },
    { q: "What happens if there is a data breach?", a: "We will notify the Information Regulator and the people affected, as POPIA requires." },
];

export default function YourDataPage() {
    return (
        <>
            <section className={`${wrap} py-12 lg:py-20`}>
                <h1 className={`${h1Class} max-w-[17ch]`}>Your customers trust you with their details</h1>
                <p className="text-pretty mt-6 max-w-[54ch] text-xl leading-normal text-ink-soft">
                    Here is how Fieldio looks after them, and what stays in your control.
                </p>
                <dl className="mt-12 grid gap-x-16 md:grid-cols-2 lg:mt-16">
                    {points.map((p) => (
                        <div key={p.title} className="border-t border-line py-7">
                            <dt className="text-xl font-semibold">{p.title}</dt>
                            <dd className="mt-2 max-w-[56ch] text-lg leading-relaxed text-ink-soft">{p.body}</dd>
                        </div>
                    ))}
                </dl>
                <div className="mt-6 flex flex-wrap gap-x-8">
                    <MoreLink href="/privacy">Privacy notice</MoreLink>
                    <MoreLink href="/terms">Terms of service</MoreLink>
                </div>
            </section>
            <FaqSection faqs={faqs} />
            <ClosingCta />
        </>
    );
}
