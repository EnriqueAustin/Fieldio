// LEGAL REVIEW REQUIRED: draft service terms. Have an attorney review before launch.
import { pageMetadata } from "@/lib/site/seo";
import { LegalPage } from "@/components/site/legal-page";

export const metadata = pageMetadata({
    title: "Terms of service | Fieldio",
    description: "The terms for using Fieldio, the job management platform for trade businesses.",
    path: "/terms",
});

export default function TermsPage() {
    return (
        <LegalPage title="Terms of service" updated="17 December 2026">
            <section>
                <p>
                    These terms govern use of Fieldio, a field-service management platform provided to trade
                    businesses (&quot;the Customer&quot;), and use of the customer-facing booking, portal and payment
                    pages that the Customer makes available to its own clients. By creating an account or using the
                    service you agree to these terms.
                </p>
            </section>

            <section>
                <h2>The service</h2>
                <p>
                    Fieldio provides tools for scheduling, dispatch, quoting, invoicing, payments, customer messaging
                    and records. We may improve, change or retire features, and will give reasonable notice of
                    changes that materially reduce functionality.
                </p>
            </section>

            <section>
                <h2>Accounts and users</h2>
                <ul>
                    <li>The Customer is responsible for its users, their roles and the accuracy of information entered.</li>
                    <li>Keep login details confidential and tell us promptly of any unauthorised use.</li>
                    <li>You must be authorised to bind the business you register.</li>
                </ul>
            </section>

            <section>
                <h2>Customer data and POPIA</h2>
                <p>
                    The Customer owns the data it loads into Fieldio. For personal information about the
                    Customer&apos;s own clients, the Customer is the responsible party and Fieldio is its operator and
                    processes that information only on the Customer&apos;s instructions and to run the service. The
                    Customer must have a lawful basis to process that information and must honour opt-outs, including
                    SMS STOP replies. See our Privacy notice for details.
                </p>
            </section>

            <section>
                <h2>Messaging</h2>
                <p>
                    The Customer is responsible for the content and lawfulness of messages sent through the
                    platform, including consent for marketing messages. Delivery of SMS, WhatsApp and email depends
                    on third-party carriers and providers and is not guaranteed.
                </p>
            </section>

            <section>
                <h2>Payments</h2>
                <p>
                    Online payments are processed by a third-party payment provider under its own terms. Fieldio is
                    not a bank and does not hold customer funds. The Customer is responsible for the accuracy of
                    invoices, tax treatment (including VAT) and any statutory compliance certificates it issues.
                </p>
            </section>

            <section>
                <h2>Fees</h2>
                <p>
                    Subscription fees, if any, are as agreed when you sign up and are payable in South African rand.
                    We will give notice before changing fees.
                </p>
            </section>

            <section>
                <h2>Acceptable use</h2>
                <ul>
                    <li>No unlawful, fraudulent or abusive use, and no sending of spam.</li>
                    <li>No attempts to break, overload or reverse engineer the service or access other customers&apos; data.</li>
                </ul>
            </section>

            <section>
                <h2>Availability and liability</h2>
                <p>
                    We work to keep the service available and your data backed up, but it is provided as is without a
                    guarantee of uninterrupted operation. To the extent the law allows, Fieldio is not liable for
                    indirect or consequential loss, or loss of profit, and total liability is limited to the fees paid
                    in the preceding twelve months. Nothing here limits liability that cannot lawfully be limited,
                    including under the Consumer Protection Act.
                </p>
            </section>

            <section>
                <h2>Termination and data export</h2>
                <p>
                    Either party may end the agreement on written notice. On request the Customer can export its data
                    before closure. After closure we delete or de-identify data subject to legal retention requirements.
                </p>
            </section>

            <section>
                <h2>General</h2>
                <p>
                    These terms are governed by the laws of the Republic of South Africa. We may update them and will
                    post the new version here; continued use after the change means you accept it. Questions:
                    legal@fieldio.app.
                </p>
            </section>
        </LegalPage>
    );
}
