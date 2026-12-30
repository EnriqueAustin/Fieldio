import { ArrowRight } from "lucide-react";
import { demoHref, foundingHref, waLink, whatsapp } from "@/lib/site/content";
import { pageMetadata } from "@/lib/site/seo";
import { h1Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Contact Fieldio on WhatsApp",
    description: "Start a free trial, ask for a demo or get help with Fieldio. Send us a WhatsApp on 073 859 5637.",
    path: "/contact",
});

const reasons = [
    { title: "Start a free trial", body: "Tell us your trade and how many people you have. We set up your company with you.", href: whatsapp.href },
    { title: "See a demo", body: "Not ready to start? Ask us to show you how it works first.", href: demoHref },
    { title: "Ask about the founding offer", body: "Team at R499 a month for the first 12 months, for the first 10 firms.", href: foundingHref },
    { title: "Get help", body: "Already using Fieldio? Tell us what you were doing and send a screenshot if you can.", href: waLink("Hi, I use Fieldio and I need help with: ") },
];

export default function ContactPage() {
    return (
        <section className={`${wrap} grid gap-12 py-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-20 lg:py-20`}>
            <div>
                <h1 className={h1Class}>Talk to us on WhatsApp</h1>
                <p className="mt-6 max-w-[42ch] text-xl leading-normal text-ink-soft">
                    Pick the closest reason and the first message is typed for you. Or save the number:
                </p>
                <p className="mt-6 text-[clamp(2rem,4vw,3rem)] font-[720] tabular-nums tracking-[-0.02em]">{whatsapp.display}</p>
                <p className="mt-8 max-w-[46ch] leading-relaxed text-ink-soft">
                    For a question about your personal information, email{" "}
                    <a href="mailto:privacy@fieldio.app" className="font-semibold underline underline-offset-4">
                        privacy@fieldio.app
                    </a>
                    . If a business booked, quoted or invoiced you through Fieldio, please contact that business.
                </p>
            </div>
            <ul className="border-t border-ink">
                {reasons.map((r) => (
                    <li key={r.title} className="border-b border-line">
                        <a href={r.href} target="_blank" rel="noopener" className="group/row flex items-center justify-between gap-6 py-6">
                            <span>
                                <span className="block text-xl font-semibold group-hover/row:text-brand">{r.title}</span>
                                <span className="mt-1 block max-w-[48ch] leading-relaxed text-ink-soft">{r.body}</span>
                            </span>
                            <ArrowRight aria-hidden="true" className="size-6 shrink-0 text-brand" />
                        </a>
                    </li>
                ))}
            </ul>
        </section>
    );
}
