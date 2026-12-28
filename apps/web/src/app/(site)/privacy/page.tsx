// LEGAL REVIEW REQUIRED: draft POPIA notice. Have an attorney review before launch.
import { pageMetadata } from "@/lib/site/seo";
import { LegalPage } from "@/components/site/legal-page";

export const metadata = pageMetadata({
    title: "Privacy notice | Fieldio",
    description: "How Fieldio processes personal information under POPIA, and how to use your rights.",
    path: "/privacy",
});

export default function PrivacyPage() {
    return (
        <LegalPage title="Privacy notice" updated="17 December 2026">
            <section>
                <p>
                    This notice explains how personal information is processed under the Protection of Personal
                    Information Act 4 of 2013 (POPIA) when you use Fieldio, or when a business that uses Fieldio
                    (for example a plumber, electrician or other trade business) books, quotes, services or invoices you.
                </p>
                <p>
                    Fieldio provides field-service software. For information about a business&apos;s own customers,
                    that business is the responsible party and Fieldio acts as its operator. For our own business
                    account holders, staff users and website visitors, Fieldio is the responsible party.
                </p>
            </section>

            <section>
                <h2>Personal information we process</h2>
                <ul>
                    <li>Identity and contact details: name, email address, phone number, and service or billing addresses.</li>
                    <li>Job and service records: requested work, appointment times, job notes, photos, completed forms and signatures, and compliance certificates.</li>
                    <li>Financial records: quotes, invoices, payments and balances, and VAT numbers where supplied. We do not store full card numbers; card payments are handled by the payment provider.</li>
                    <li>Communications: SMS, WhatsApp and email messages sent to or received from you through the platform.</li>
                    <li>Staff and technician data: login details, role, and, while a technician is on a job, location data used for dispatch and live arrival tracking.</li>
                    <li>Technical data: device and browser information, IP address and logs used for security.</li>
                </ul>
            </section>

            <section>
                <h2>Why we process it</h2>
                <ul>
                    <li>To perform the service you or the business requested: scheduling, dispatching, completing and invoicing jobs.</li>
                    <li>To send job notifications such as booking confirmations, arrival updates, quotes and invoices.</li>
                    <li>To collect payment and keep financial records as required by tax and company law.</li>
                    <li>To keep the platform secure, prevent fraud and fix errors.</li>
                    <li>To comply with legal obligations and respond to lawful requests.</li>
                </ul>
            </section>

            <section>
                <h2>Operators and third parties</h2>
                <p>
                    We share personal information only where needed to run the service, with providers bound by
                    confidentiality and security obligations. These include providers of SMS and WhatsApp messaging,
                    email delivery, cloud hosting and file storage, payment processing, and bot-protection on public forms.
                    Some providers may process information outside South Africa; where they do, we require protection
                    comparable to POPIA.
                </p>
            </section>

            <section>
                <h2>Messages and opting out</h2>
                <p>
                    You can stop SMS messages at any time by replying STOP to the message. To stop emails, reply to the
                    message or contact the business that sent it. Service-critical
                    messages about a job you booked may still be sent where permitted by law.
                </p>
            </section>

            <section>
                <h2>How long we keep information</h2>
                <p>
                    We keep information for as long as the business account is active and as long afterwards as
                    needed for the purposes above. Tax and accounting records are kept for at least five years, as
                    South African law requires. When information is no longer needed it is deleted or de-identified.
                </p>
            </section>

            <section>
                <h2>Security</h2>
                <p>
                    We use access controls, encrypted connections and role-based permissions so that staff see only
                    what their role needs. If a security compromise affects your information, we will notify the
                    Information Regulator and affected people as POPIA requires.
                </p>
            </section>

            <section>
                <h2>Your rights</h2>
                <p>You may ask us or the business that holds your information to:</p>
                <ul>
                    <li>confirm whether it holds personal information about you and give you a copy;</li>
                    <li>correct or delete information that is inaccurate, irrelevant or unlawfully held;</li>
                    <li>stop processing your information or object to direct marketing.</li>
                </ul>
                <p>
                    To make a request about information held by a trade business, contact that business directly.
                    For requests to Fieldio, email the privacy contact below. We may need to verify your identity first.
                </p>
            </section>

            <section>
                <h2>Complaints</h2>
                <p>
                    If you are unhappy with how your information is handled, please contact us first. You may also
                    lodge a complaint with the Information Regulator (South Africa): JD House, 27 Stiemens Street,
                    Braamfontein, Johannesburg; email complaints.IR@inforegulator.org.za; website inforegulator.org.za.
                </p>
            </section>

            <section>
                <h2>Privacy contact</h2>
                <p>Email privacy@fieldio.app for questions or requests about this notice.</p>
            </section>
        </LegalPage>
    );
}
