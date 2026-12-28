import type { ReactNode } from "react";

type Guide = {
    slug: string;
    title: string;
    description: string;
    body: ReactNode;
    sources?: { href: string; label: string }[];
    related: { href: string; label: string };
};

export const guides: Guide[] = [
    {
        slug: "how-to-quote-a-job",
        title: "How to quote a job so the customer says yes",
        description: "What to put on a trade quote in South Africa, how long it should stay valid, and what the Consumer Protection Act says about estimates.",
        related: { href: "/free-quote-maker", label: "Make a free quote" },
        sources: [
            {
                href: "https://www.acts.co.za/consumer-protection/15_pre_authorisation_of_repair_or_maintenance_services",
                label: "Consumer Protection Act 68 of 2008, section 15",
            },
        ],
        body: (
            <>
                <p>A good quote answers three questions: what will you do, what will it cost, and what happens next. If the customer has to phone you to find out, you give them time to phone someone else.</p>
                <h2>What to put on it</h2>
                <ul>
                    <li>Your business name, phone number and address, and your registration number if you have one</li>
                    <li>The customer's name and the address where the work happens</li>
                    <li>A quote number, the date and the date it is valid until</li>
                    <li>Each part of the work on its own line, with quantity and price</li>
                    <li>The total, and whether it includes VAT</li>
                    <li>The deposit, if you want one, and how to pay it</li>
                    <li>What is not included</li>
                </ul>
                <h2>Say what is not included</h2>
                <p>Most arguments start here. If you are replacing a geyser, say whether the price covers ceiling repairs, new pipework or the CoC. One line now is easier than a phone call at the end.</p>
                <h2>Get the yes in writing</h2>
                <p>Section 15 of the Consumer Protection Act covers repair and maintenance work where the customer asks for an estimate. In short:</p>
                <ul>
                    <li>You may not charge for the work unless the customer approved your estimate, turned down an estimate and approved the work, or approved a maximum amount.</li>
                    <li>You may not charge more than the estimate unless you tell the customer about the extra cost and they agree to carry on.</li>
                    <li>You may only charge for preparing the estimate if you gave the price for that first and the customer agreed.</li>
                </ul>
                <p>So when you open the wall and find something worse, stop, send a new price and wait for the yes. A WhatsApp message is a record. A chat in the driveway isn't.</p>
                <h2>Put an end date on it</h2>
                <p>Copper and geyser prices move. A valid-until date protects you, and it gives you a reason to follow up. Thirty days is a common choice. Use less when your supplier's price is only good for a week.</p>
                <h2>Follow up once</h2>
                <p>Two or three days after you send it, ask if they have questions. Keep it to that. If you know they have opened the quote, phone. If they haven't, send it again.</p>
            </>
        ),
    },
    {
        slug: "tax-invoice-south-africa",
        title: "What a tax invoice must show in South Africa",
        description: "The details SARS requires on a tax invoice, when a shorter invoice is enough, and the VAT registration threshold from April 2026.",
        related: { href: "/features/quotes-and-invoices", label: "Invoicing in Fieldio" },
        sources: [
            { href: "https://www.sars.gov.za/businesses-and-employers/government/tax-invoices/", label: "SARS: Tax invoices" },
            { href: "https://www.sars.gov.za/types-of-tax/value-added-tax/", label: "SARS: Value-Added Tax" },
            {
                href: "https://www.sars.gov.za/about/sars-tax-and-customs-system/budget/budget-2026-frequently-asked-questions/",
                label: "SARS: Budget 2026 questions on the VAT thresholds",
            },
        ],
        body: (
            <>
                <p>If you are registered for VAT, your business customers need a proper tax invoice from you to claim the VAT back. If a detail is missing, they will send it back and pay you later.</p>
                <h2>The list for a full tax invoice</h2>
                <p>SARS says you must issue a full tax invoice when the price is more than R5,000. It must show:</p>
                <ul>
                    <li>The words "Tax Invoice", "VAT Invoice" or "Invoice"</li>
                    <li>Your name, address and VAT number</li>
                    <li>The customer's name and address, and their VAT number if they are registered</li>
                    <li>An invoice number and the date</li>
                    <li>A description of the goods or work</li>
                    <li>The quantity or volume</li>
                    <li>The value, the VAT and the total</li>
                </ul>
                <h2>Smaller jobs</h2>
                <p>For R5,000 or less you may issue a shorter, abridged tax invoice. For R50 or less no tax invoice is needed, though a slip that shows the VAT is. Many firms use the full version for everything, because then there is only one way to do it.</p>
                <h2>When to send it</h2>
                <p>SARS allows 21 days from the time of the supply. Don't use them. The customer is happiest with your work on the day you finish it.</p>
                <h2>Do you have to register for VAT?</h2>
                <p>
                    From 1 April 2026 the threshold for compulsory registration went up from R1 million to <strong>R2.3 million</strong> in taxable sales over 12 months. The threshold for choosing to register went up from R50,000 to R120,000. SARS says it applies the new thresholds to applications from that date, even though the law was still to be finalised when it published its answers.
                </p>
                <p>Ask your accountant before you register or cancel. Cancelling can mean paying VAT on stock and tools you still own.</p>
                <h2>If you are not registered</h2>
                <p>You may not charge VAT or show a VAT number. Send an ordinary invoice with your details, the work, the total and how to pay.</p>
            </>
        ),
    },
    {
        slug: "electrical-coc",
        title: "Electrical CoCs explained for contractors",
        description: "Who may issue an electrical certificate of compliance, when a new one is needed, and the two-year rule when a property is sold.",
        related: { href: "/trades/electricians", label: "Fieldio for electricians" },
        sources: [{ href: "https://www.saflii.org/za/legis/consol_reg/eir342/", label: "Electrical Installation Regulations, regulations 7 and 9 (SAFLII)" }],
        body: (
            <>
                <p>An electrical certificate of compliance says an installation was inspected and tested, and met the safety standard. The rules are in the Electrical Installation Regulations, under the Occupational Health and Safety Act.</p>
                <h2>Who may issue one</h2>
                <p>Only a <strong>registered person</strong>. That means someone registered as an electrical tester for single phase, an installation electrician or a master installation electrician. The certificate must come with a test report. A CoC without the test report is not complete.</p>
                <h2>When a new one is needed</h2>
                <ul>
                    <li><strong>New installations.</strong> The user or landlord must have a valid certificate.</li>
                    <li><strong>Additions and alterations.</strong> If you add to an installation that already has a CoC, the new work needs one too, at the least. A new stove circuit or an inverter counts.</li>
                    <li><strong>Sale of a property.</strong> Ownership may not change if the certificate is older than two years.</li>
                    <li><strong>Older installations.</strong> One that existed before 23 October 1992, and has not changed owner since 1 March 1994, is exempt until someone alters it. Then the whole installation needs a certificate.</li>
                </ul>
                <h2>When you find a fault</h2>
                <p>The registered person must refuse to issue the certificate until the fault is fixed. This is where a clear quote matters: list each fault with a photo and a price, so the customer can see why the certificate has to wait.</p>
                <h2>What to keep</h2>
                <ul>
                    <li>A copy of the certificate and test report</li>
                    <li>The certificate number, address and date</li>
                    <li>Photos of the DB board and any faults, before and after</li>
                    <li>A note of what you did not test, and why</li>
                </ul>
                <p>You will be asked for it again, often by an estate agent in a hurry. File it so you can find it by address.</p>
            </>
        ),
    },
    {
        slug: "plumbing-coc",
        title: "Plumbing CoCs explained for plumbers",
        description: "What a PIRB certificate of compliance is, who may issue it, which work needs one and what to keep on file for each job.",
        related: { href: "/trades/plumbers", label: "Fieldio for plumbers" },
        sources: [
            { href: "https://www.pirb.co.za/coc/", label: "PIRB: Certificate of Compliance" },
            { href: "https://www.pirb.co.za/", label: "PIRB: verify a plumber or a CoC" },
        ],
        body: (
            <>
                <p>The Plumbing Industry Registration Board (PIRB) describes its CoC as a declaration by a licensed plumber that the work they did is up to standard. You are putting your own name to it.</p>
                <h2>Who issues it</h2>
                <p>A plumber who is licensed with the PIRB. Anyone can check on the PIRB website whether a plumber is registered, and whether a certificate was logged. Customers and insurers do check.</p>
                <h2>Which work needs one</h2>
                <p>The PIRB says a CoC must be issued on all plumbing work done by a licensed plumber, subject to its requirements. It names geysers, solar water heaters and heat pumps as examples. If you are not sure about a small repair, ask the PIRB.</p>
                <h2>Selling a house</h2>
                <p>Rules for property sales come from municipal by-laws, so they differ from place to place. Cape Town is the best-known example with its own requirement. Check with the municipality before you tell a seller what they need.</p>
                <h2>Who gets a copy</h2>
                <p>The PIRB sets out three copies: one for the owner, one for the municipality or insurer if they need it, and one for the plumber to keep safe. It has also said that paper certificates will be phased out, so check how certificates are being issued now.</p>
                <h2>What to photograph on a geyser job</h2>
                <ul>
                    <li>The rating plate, with the make, size and serial number</li>
                    <li>The pressure control valve</li>
                    <li>The T&amp;P safety valve and where it discharges</li>
                    <li>The vacuum breakers</li>
                    <li>The drip tray and its overflow</li>
                </ul>
                <p>Take these before you close the ceiling. If there is an insurance claim in three years, five photos and a certificate number will answer most of the questions.</p>
            </>
        ),
    },
    {
        slug: "get-paid-on-time",
        title: "How to get paid on time as a trade business",
        description: "A simple routine for trade businesses: agree the terms, take a deposit, invoice the same day and send reminders after 3, 7 and 14 days.",
        related: { href: "/features/quotes-and-invoices", label: "Reminders in Fieldio" },
        body: (
            <>
                <p>Late payment often starts with a late invoice. You can't control when a customer pays, but you can remove most of the reasons they don't.</p>
                <h2>Before the job</h2>
                <ul>
                    <li><strong>Put the terms on the quote.</strong> Say when payment is due: on completion, or in seven days. "Net 30" makes sense for a body corporate, not for a leaking tap.</li>
                    <li><strong>Ask for a deposit on bigger jobs.</strong> It should at least cover the materials you have to buy.</li>
                    <li><strong>Ask who pays.</strong> The tenant who lets you in is often not the person who settles the invoice.</li>
                </ul>
                <h2>On the day</h2>
                <ul>
                    <li>Get a signature that the work is done.</li>
                    <li>Take the after photos.</li>
                    <li>Send the invoice before the end of the day.</li>
                    <li>Make paying easy: a pay link, and bank details with a clear reference.</li>
                </ul>
                <h2>A reminder routine</h2>
                <p>Decide on it once, then do the same for everyone. That way it isn't personal.</p>
                <ol>
                    <li><strong>3 days late:</strong> a friendly email with the invoice attached.</li>
                    <li><strong>7 days late:</strong> a short message with the amount and the pay link.</li>
                    <li><strong>14 days late:</strong> a phone call. Ask for a date, and write it down.</li>
                    <li><strong>After that:</strong> stop new work until the account is settled, and get advice before you add interest or hand it over.</li>
                </ol>
                <p>Here is wording you can use for the first one:</p>
                <p className="rounded-2xl bg-copper-wash px-5 py-4 text-ink">
                    Hi [name], a reminder that invoice [number] for [amount] was due on [date]. The invoice is attached. Please let me know if anything is unclear. Thank you.
                </p>
                <h2>Look at the list every week</h2>
                <p>Pick a day and go through everything that is unpaid, oldest first. The older a debt gets, the harder it is to collect, so ten minutes on a Monday is well spent.</p>
            </>
        ),
    },
    {
        slug: "digital-job-cards",
        title: "Moving from paper job cards to your phone",
        description: "What a good job card needs, where paper and WhatsApp let you down, and how to switch your team over without stopping work.",
        related: { href: "/getting-started", label: "How Fieldio setup works" },
        body: (
            <>
                <p>Paper job cards work until one gets wet, lost or left in the van. WhatsApp groups work until you need to find last month's photo. You don't need software to fix this, but you do need one place where the whole job lives.</p>
                <h2>What a job card needs</h2>
                <ul>
                    <li>Customer, phone number and the address of the work</li>
                    <li>What the customer said was wrong, in their words</li>
                    <li>Who went, when they arrived and when they left</li>
                    <li>What was done, and what still needs doing</li>
                    <li>Parts used, with quantities</li>
                    <li>Before and after photos</li>
                    <li>Certificate number, if the job needed one</li>
                    <li>The customer's signature</li>
                </ul>
                <p>If your paper card has all of this and the office gets it the same day, you are ahead of most. If not, look at which lines are usually empty. Those are the ones costing you money.</p>
                <h2>Where the money leaks</h2>
                <ul>
                    <li>Parts that were fitted but never written down, so never invoiced</li>
                    <li>Cards that reach the office on Friday for a job done on Monday</li>
                    <li>Second visits because nobody knew what the first tech found</li>
                </ul>
                <h2>How to switch without stopping work</h2>
                <ol>
                    <li><strong>Start with one tech.</strong> Choose the one the others listen to, not the one who is best with phones.</li>
                    <li><strong>Run a week of real jobs.</strong> Keep the paper card as a backup for that week only.</li>
                    <li><strong>Fix what annoyed them.</strong> Usually it is a checklist that is too long.</li>
                    <li><strong>Move everyone on the same Monday.</strong> Two systems at once is worse than either one.</li>
                    <li><strong>Stop accepting paper.</strong> If the office still types up cards, nobody will change.</li>
                </ol>
                <h2>Ask about signal</h2>
                <p>Your techs work in basements, roof spaces and on farms. Whatever you choose, switch a phone to flight mode during the trial and try to finish a job on it.</p>
            </>
        ),
    },
];
