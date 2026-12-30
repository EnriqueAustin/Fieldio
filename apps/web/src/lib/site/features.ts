import type { Faq } from "./content";

export type Shot = { name: string; alt: string };
export type Block = { title: string; body: string; points?: string[]; shot?: Shot };
export type FeaturePage = {
    slug: string;
    title: string;
    description: string;
    h1: string;
    intro: string;
    hero: Shot;
    blocks: Block[];
    also: { title: string; body: string }[];
    faqs: Faq[];
    next: string[];
};

export const featurePages: FeaturePage[] = [
    {
        slug: "scheduling",
        title: "Job scheduling and dispatch software for trades | Fieldio",
        description: "Plan every technician's day on one drag-and-drop board. Find free slots, get a suggested tech and tell customers when a job moves.",
        h1: "See who is free before you promise a time",
        intro: "The dispatch board shows every tech and every job for the day or week. Drag a job onto a tech and it is on their phone.",
        hero: { name: "desktop-dispatch-board", alt: "Dispatch board with technicians in rows and jobs on a timeline." },
        blocks: [
            {
                title: "Fill the gaps in the day",
                body: "Unscheduled jobs wait in a list next to the board. Drop one into a gap, or let Fieldio suggest a technician and search for the next free slot.",
                points: ["Day, week and calendar views", "Leave and closed days shown on the board", "Jobs for one tech or a whole crew"],
                shot: { name: "desktop-dispatch-week", alt: "Week view of the dispatch board." },
            },
            {
                title: "Know how the day is going",
                body: "The Today board shows who is on site, who is on the way and what still needs someone. It updates as techs tap through their jobs, so you phone them less.",
                points: ["Emergencies and unassigned work at the top", "Finished jobs listed, ready to invoice", "Live map when your techs share their location"],
                shot: { name: "desktop-dashboard-today", alt: "Today board showing technicians on site and on the way." },
            },
        ],
        also: [
            { title: "Tell the customer", body: "Send a message when a visit is booked or moved. Untick it when you'd rather phone." },
            { title: "Repeat work", body: "Set up a service plan once and the next visits are created for you." },
            { title: "Job types", body: "Save the time, checklist and priority for the work you do most, then pick it when you book." },
            { title: "Follow-up jobs", body: "Start the return visit from the first job, with the customer and address filled in." },
        ],
        faqs: [
            { q: "Can I move a job after the tech has seen it?", a: "Yes. Drag it to a new time or another tech and their phone updates. You choose whether the customer gets a message." },
            { q: "Can two people work on one job?", a: "Yes. Put a crew on the job and it shows on each person's phone." },
            { q: "What if a tech has no signal when I move their job?", a: "Their phone catches up when the signal returns. Anything they had already done on the job is kept, and you get an alert to check it." },
        ],
        next: ["/features/technician-app", "/features/customers"],
    },
    {
        slug: "technician-app",
        title: "Technician app that works with patchy signal | Fieldio",
        description: "A phone app for plumbers, electricians and field teams: today's jobs, navigation, checklists, photos and customer sign-off, even when the signal drops.",
        h1: "Everything your tech needs for the next job",
        intro: "Your tech opens the app and sees where to go next. No timesheets, no paper, and no prices.",
        hero: { name: "phone-tech-today", alt: "Technician app showing the next job with Navigate, Waze, Call and WhatsApp buttons." },
        blocks: [
            {
                title: "Get there and get started",
                body: "The next job sits at the top with one-tap navigation in Google Maps or Waze, and buttons to call or WhatsApp the customer.",
                points: ["Today's stops with driving time", "The week ahead", "On the way, on site and done, with one tap each"],
                shot: { name: "phone-tech-week-schedule", alt: "A technician's week schedule with today's jobs listed by time." },
            },
            {
                title: "Do the job your way",
                body: "Put your checklist on the job and mark the items that can't be skipped. The job won't close until those are ticked.",
                points: ["Before and after photos you can draw on", "Notes by typing or voice", "Expenses with a photo of the slip"],
                shot: { name: "phone-tech-checklist", alt: "Service checklist with three of seven items ticked." },
            },
            {
                title: "Finish it on site",
                body: "Your tech adds the parts and labour they used, and the customer signs on the phone. The office can invoice while the tech drives to the next job.",
                points: ["Parts picked from your price book", "Quantities only, never prices or costs", "Signature kept on the job"],
                shot: { name: "phone-tech-customer-signature", alt: "Customer signature captured on the phone." },
            },
        ],
        also: [
            { title: "Weak signal", body: "Jobs already loaded stay on the phone. Photos, notes, forms and signatures wait and send when the signal is back." },
            { title: "Job clock", body: "The status your tech taps records the time. The office can correct it." },
            { title: "PIN sign-in", body: "Techs sign in with a cellphone number and a 6-digit PIN. No email address needed." },
            { title: "Van stock", body: "Techs see what is on their van and record what they use." },
        ],
        faqs: [
            { q: "Is it in the App Store or Google Play?", a: "No. Your tech opens a link we help you send on WhatsApp and adds Fieldio to their home screen. It then opens like any other app." },
            { q: "What works without signal?", a: "Jobs that were already loaded, and everyday actions on them: status, checklist, notes, photos, parts, forms and signatures. New jobs need a connection to arrive." },
            { q: "Can techs quote on site?", a: "Only if you allow it. It is off to start with, so techs ask the office for a quote and your prices stay private." },
            { q: "What if someone loses their phone?", a: "Send them a new PIN link. Choosing a new PIN signs the old phone out." },
        ],
        next: ["/features/coc-and-forms", "/features/scheduling"],
    },
    {
        slug: "quotes-and-invoices",
        title: "Quoting and invoicing software for trades in rand | Fieldio",
        description: "Quote from your price book, let customers approve online, then send a tax invoice with a PayFast or Stripe pay link. Track who owes you.",
        h1: "Quote it, do it, get paid for it",
        intro: "Build the quote from your price book. When the job is done the same lines become the invoice, so you type them once.",
        hero: { name: "desktop-quotes", alt: "Quotes list with draft, sent, approved, declined and expired tabs." },
        blocks: [
            {
                title: "Quotes customers can say yes to",
                body: "Your customer opens the quote on their phone and approves it, declines it or asks for a change. You see when they have opened it, so you know who to follow up.",
                points: ["Good, better and best options", "Deposits before work starts", "A valid-until date on every quote"],
                shot: { name: "phone-office-quote-detail", alt: "Approved quote with line items on a phone." },
            },
            {
                title: "Invoices out the same day",
                body: "Finished jobs wait in a ready-to-invoice queue. Send one, or do the whole batch. Each email carries the PDF and a link to pay by PayFast or Stripe.",
                points: ["VAT and non-VAT invoices", "Credit notes and statements", "EFT payments recorded in batches"],
                shot: { name: "phone-office-invoice-detail", alt: "Paid tax invoice on a phone." },
            },
            {
                title: "Know who owes you",
                body: "Aged debtors shows what is overdue and by how long. Turn on reminders and Fieldio follows up for you after 3, 7 and 14 days.",
                points: ["Balances by customer", "Reminder wording you can change", "Turn reminders on or off for the business"],
                shot: { name: "desktop-invoices-aged-debtors", alt: "Invoices screen with aged debtors totals by age bracket." },
            },
        ],
        also: [
            { title: "Price book", body: "Keep your parts, labour and call-out fees in one list. Import it from a spreadsheet." },
            { title: "Markup rules", body: "Set your markup once and let the price follow the cost." },
            { title: "Sage exports", body: "Download invoices, receipts, expenses and customers in a Sage-ready format." },
            { title: "Your own details", body: "Your logo, bank details, VAT number and invoice prefix on every document." },
        ],
        faqs: [
            { q: "Can I invoice if I'm not registered for VAT?", a: "Yes. Leave the VAT number blank in your company settings and no VAT is added. Fill it in when you register." },
            { q: "Do I need PayFast or Stripe?", a: "No. Put your bank details on the invoice and record EFT, cash or card payments yourself. PayFast and Stripe charge their own fees." },
            { q: "Does it sync with Xero, QuickBooks or Sage?", a: "There is no live sync yet. Fieldio exports files in a Sage-ready format, with a reconciliation report." },
        ],
        next: ["/features/reports-and-stock", "/features/customers"],
    },
    {
        slug: "coc-and-forms",
        title: "CoC records and digital forms for plumbers and electricians | Fieldio",
        description: "Keep the tests, photos and signature behind every plumbing and electrical CoC with the job, and find any certificate by number, customer or address.",
        h1: "Find any CoC in seconds",
        intro: "The checks, photos and signature behind each certificate stay with the job. When a customer or insurer asks two years later, search the address.",
        hero: { name: "desktop-coc-register", alt: "CoC register listing certificate records by number, customer, technician and date." },
        blocks: [
            {
                title: "Records made for your trade",
                body: "The plumbing record covers geyser details, safety valves and the photos to take. The electrical record covers the DB board, test results for each circuit and earthing.",
                points: ["The official CoC number on every record", "Required photos and checks", "Signed on the phone, saved as a PDF"],
                shot: { name: "phone-tech-job-card", alt: "Job card on the technician app with status progress." },
            },
            {
                title: "Only the right people sign",
                body: "Choose who in your team may complete a CoC record. If a job type needs one, the job can't be closed without it.",
                points: ["Permission set for each person", "CoC required on chosen job types", "Mistakes are voided and replaced, never erased"],
                shot: { name: "desktop-job-types", alt: "Job types for a plumbing firm, each with a checklist and required items." },
            },
        ],
        also: [
            { title: "Build your own forms", body: "Make a site safety form, a handover sheet or an inspection with your own questions, photos and signatures." },
            { title: "CoC register", body: "Search by number, customer or address, or filter by type, technician, date and status." },
            { title: "Send it to the customer", body: "Email the record as a PDF from the job." },
            { title: "Export", body: "Download the register as a spreadsheet." },
        ],
        faqs: [
            { q: "Does Fieldio issue the official certificate?", a: "No. A plumbing CoC is issued through the PIRB by a licensed plumber, and an electrical CoC by a registered person. Fieldio keeps your firm's record behind it, with the official number on it." },
            { q: "Can I use my own form?", a: "Yes. Build it with text, choices, pass or fail, photos and signatures. We can help you set up the first one." },
        ],
        next: ["/guides/electrical-coc", "/guides/plumbing-coc"],
    },
    {
        slug: "customers",
        title: "Customer portal, online booking and history for trades | Fieldio",
        description: "Give customers a booking page, a live on-the-way link and one place to approve quotes and see invoices. Keep every site and job on record.",
        h1: "Fewer calls asking where the plumber is",
        intro: "Customers book online, follow the tech on the way, approve quotes and see their invoices, all from a link.",
        hero: { name: "phone-customer-portal", alt: "Customer portal showing jobs, invoices and the balance owing." },
        blocks: [
            {
                title: "Let them book while you work",
                body: "Share your booking page on your website, Facebook or WhatsApp. Customers pick a time and tell you what's wrong, and you confirm it.",
                points: ["Times from your business hours", "Requests wait for you to accept", "Works on any phone, with no app"],
                shot: { name: "phone-customer-booking", alt: "Booking page where a customer picks a day and time slot." },
            },
            {
                title: "One link for everything they need",
                body: "The portal shows a customer their own jobs, quotes and invoices. They can approve a quote, pay a deposit or ask for a change without phoning.",
                points: ["No password for the customer", "You can cancel a link at any time", "Self-service rescheduling, if you allow it"],
                shot: { name: "phone-office-quote-detail", alt: "Quote with line items as shown on a phone." },
            },
        ],
        also: [
            { title: "On-the-way link", body: "When a tech sets off, the customer can follow them on a live map." },
            { title: "Sites and equipment", body: "Keep several addresses for one customer, with the geyser, DB board or unit fitted at each." },
            { title: "Leads and inbox", body: "Track enquiries and keep SMS and WhatsApp messages with the customer." },
            { title: "Reviews", body: "Ask for a review after a job is done." },
        ],
        faqs: [
            { q: "Do customers need to install anything?", a: "No. They open a link in their phone's browser." },
            { q: "Can I bring my customer list with me?", a: "Yes. Import it from a CSV file, which Excel and Google Sheets can both save. Each file can hold 2,000 customers." },
            { q: "Can customers stop messages?", a: "Yes. They can reply STOP to an SMS or switch messages off in the portal, and Fieldio keeps to it." },
        ],
        next: ["/features/scheduling", "/features/quotes-and-invoices"],
    },
    {
        slug: "reports-and-stock",
        title: "Job costing, reports and van stock for trades | Fieldio",
        description: "See what each job made after labour and parts, track stock on every van, and export to Sage. Built for small South African trade firms.",
        h1: "Know which jobs make you money",
        intro: "Fieldio sets the hours, parts and expenses on each job against what you invoiced, so you see the profit, not only the turnover.",
        hero: { name: "desktop-kpi", alt: "KPI dashboard with revenue, average job value, close rate and quote funnel." },
        blocks: [
            {
                title: "Profit on every job",
                body: "Time comes from the job clock, parts from the price book and expenses from the slips your techs photograph. You don't capture any of it twice.",
                points: ["Cost, invoice total and margin for each job", "Hours and earnings by technician", "This period against the last"],
                shot: { name: "desktop-jobs-list", alt: "Jobs list with filters and status badges." },
            },
            {
                title: "Stock that matches the van",
                body: "Track what is in the store and on each van. When a tech uses a part on a job, the count goes down.",
                points: ["Low-stock alerts", "Transfers between store and vans", "Suppliers and purchase orders"],
                shot: { name: "phone-tech-line-items", alt: "Parts and quantities added on the technician app, with no prices." },
            },
        ],
        also: [
            { title: "Monday summary", body: "Owners can get a weekly email with money in, unpaid invoices and jobs done." },
            { title: "Sage-ready exports", body: "Invoices, receipts, expenses, customers and job costing, with a reconciliation report." },
            { title: "Branches", body: "Keep jobs and teams separate for each branch and see the whole business." },
            { title: "Roles", body: "Give the bookkeeper, dispatcher and techs access to only what they need." },
        ],
        faqs: [
            { q: "Do I have to use stock control?", a: "No. Stock, suppliers and several other modules can be switched off, so your menu stays short." },
            { q: "Can my bookkeeper have a login?", a: "Yes. There is an accountant role. It counts as one of the users on your plan." },
        ],
        next: ["/features/quotes-and-invoices", "/features/technician-app"],
    },
];
