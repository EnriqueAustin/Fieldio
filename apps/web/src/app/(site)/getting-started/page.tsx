import type { Faq } from "@/lib/site/content";
import { pageMetadata } from "@/lib/site/seo";
import { CheckList, ClosingCta, FaqSection, ShotFrame, TrialActions, h1Class, h2Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Getting started: how setup works | Fieldio",
    description: "How to move your trade business to Fieldio: message us, add your trade pack, import customers and prices, and send your techs a link.",
    path: "/getting-started",
});

const steps = [
    { title: "Send us a WhatsApp", body: "Tell us your trade and how many people you have. We create your company and send you a login. Your 14 days start then." },
    { title: "Add your trade pack", body: "Plumbers and electricians start with job types, checklists, a price book and customer messages. Set your own prices before you quote." },
    { title: "Bring your customers and prices", body: "Save your lists as CSV files from Excel or Google Sheets and import them. There is a template for each." },
    { title: "Add your details", body: "Your logo, bank details, VAT number if you have one, and business hours. These go on your quotes and invoices." },
    { title: "Send your techs a link", body: "Add their cellphone number and tap Send on WhatsApp. They open the link, choose a PIN and add Fieldio to their home screen." },
    { title: "Run one real job", body: "Book it, send a tech, take the photos, get the signature and send the invoice. After that, move the rest of the week across." },
];

const faqs: Faq[] = [
    { q: "Do I have to stop using my old system first?", a: "No. Run a few jobs in Fieldio while you finish the rest the old way. Move over when you're happy with it." },
    { q: "Can you import my old jobs and invoices?", a: "Customers and price books can be imported. Old jobs and invoices stay in your old system, so keep access to it or export them for your records." },
    { q: "What phones do my techs need?", a: "A smartphone with an up-to-date browser, such as Chrome on Android or Safari on iPhone." },
    { q: "Who helps us when we get stuck?", a: "Send a WhatsApp to the number that set you up." },
];

export default function GettingStartedPage() {
    return (
        <>
            <section className={`${wrap} py-12 lg:py-20`}>
                <h1 className={`${h1Class} max-w-[16ch]`}>From your first message to your first job</h1>
                <p className="text-pretty mt-6 max-w-[54ch] text-xl leading-normal text-ink-soft">
                    You don't set this up alone. We do it with you on WhatsApp, one step at a time.
                </p>
                <div className="mt-8">
                    <TrialActions />
                </div>
            </section>

            <section aria-labelledby="steps-title" className="border-y border-line bg-white">
                <div className={`${wrap} grid gap-12 py-16 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-20 lg:py-24`}>
                    <div>
                        <h2 id="steps-title" className={h2Class}>
                            Six steps
                        </h2>
                        <ol className="mt-8">
                            {steps.map((s, i) => (
                                <li key={s.title} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-line py-6">
                                    <span aria-hidden="true" className="text-2xl font-[680] leading-tight tabular-nums text-brand">
                                        {i + 1}
                                    </span>
                                    <div>
                                        <h3 className="text-xl font-semibold">{s.title}</h3>
                                        <p className="mt-1.5 max-w-[58ch] text-lg leading-relaxed text-ink-soft">{s.body}</p>
                                    </div>
                                </li>
                            ))}
                        </ol>
                    </div>
                    <div className="lg:pt-24">
                        <ShotFrame shot={{ name: "phone-tech-today", alt: "What a technician sees after signing in: the next job with contact and navigation buttons." }} />
                    </div>
                </div>
            </section>

            <section aria-labelledby="ready-title" className="bg-copper-wash">
                <div className={`${wrap} grid gap-10 py-16 lg:grid-cols-2 lg:gap-20 lg:py-20`}>
                    <div>
                        <h2 id="ready-title" className={h2Class}>
                            What to have ready
                        </h2>
                        <p className="mt-5 max-w-[46ch] text-lg leading-relaxed text-ink-soft">None of it is needed to start. It makes the first day quicker.</p>
                    </div>
                    <CheckList
                        className="text-lg"
                        items={[
                            "Names and cellphone numbers for your techs",
                            "Your customer list, if you have one",
                            "Your price list, or your last few invoices",
                            "Your logo and bank details",
                            "Next week's jobs",
                        ]}
                    />
                </div>
            </section>
            <FaqSection faqs={faqs} />
            <ClosingCta />
        </>
    );
}
