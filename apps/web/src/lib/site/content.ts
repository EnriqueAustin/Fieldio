/** A WhatsApp chat with Fieldio, with the first message already typed. */
export const waLink = (text: string) => `https://wa.me/27738595637?text=${encodeURIComponent(text)}`;

export const whatsapp = {
    display: "073 859 5637",
    href: waLink("Hi, I'd like to start a Fieldio free trial."),
};

export const foundingHref = waLink("Hi, I'd like the Fieldio founding offer: Team at R499 a month.");
export const rateTrialHref = waLink("Hi, I used the hourly rate calculator and I'd like to start a Fieldio free trial.");
export const quoteTrialHref = waLink("Hi, I used the free quote maker and I'd like to start a Fieldio free trial.");
export const demoHref = waLink("Hi, I'd like to see Fieldio before I start a trial. Can you show me how it works?");

export type Faq = { q: string; a: string };

export const meta = {
    title: "Job management software for South African trades | Fieldio",
    description:
        "Job management software for plumbers, electricians and other trades. Quotes, scheduling, CoC records and VAT invoices in rand. Free 30-day trial on WhatsApp.",
};

export const plans = [
    {
        name: "Solo",
        price: 349,
        users: "1 user",
        fit: "For the owner who quotes, works and invoices alone.",
    },
    {
        name: "Team",
        price: 999,
        users: "Up to 5 users",
        fit: "For an office person and a few techs on the road.",
        founding: 499,
    },
    {
        name: "Crew",
        price: 2499,
        users: "Up to 15 users",
        fit: "For several vans, crews and a busy dispatch board.",
    },
] as const;

export const featureGroups = [
    {
        title: "Office and dispatch",
        items: [
            "Today board: on site, on the way, unassigned, emergencies, ready to invoice",
            "Drag-and-drop dispatch board with day, week and calendar views",
            "Suggested technician and free-slot search",
            "Live technician map when location sharing is on",
            "Optional customer message when a job moves",
            "Job filters, bulk actions and export",
            "Job templates, recurring service plans and follow-up jobs",
            "Multi-person crews and van stock",
        ],
    },
    {
        title: "Technician app",
        items: [
            "Next job, today's route with driving time, week schedule",
            "Google Maps, Waze, call or WhatsApp the customer in one tap",
            "Status drives the job clock, so no timesheets",
            "Checklists with required items before completion",
            "Plumbing and electrical CoC records, plus forms you build",
            "Before and after photos, markup, files, notes, voice dictation",
            "Expenses with a receipt photo",
            "Customer signs on the phone before the job closes",
            "Parts and labour from the price book, without prices",
        ],
    },
    {
        title: "Quotes and invoices",
        items: [
            "Good, better, best quote options with deposits and expiry dates",
            "Quote pipeline with opened and not-opened tracking",
            "15% VAT tax invoices as PDFs, emailed with a PayFast or Stripe pay link",
            "Ready-to-invoice queue, batch invoicing and EFT batch receipting",
            "Aged debtors, overdue reminders, statements and credit notes",
            "Price book, flat-rate pricing and markup rules",
        ],
    },
    {
        title: "Customers and business",
        items: [
            "Multiple sites, equipment history and balances per customer",
            "Customer portal and a live “technician on the way” link",
            "Public booking page, leads, SMS and WhatsApp inbox",
            "Review requests, campaigns, memberships and warranty claims",
            "KPI dashboard, job costing, margins and technician earnings",
            "Sage-ready exports with a reconciliation report",
            "Stock with low-stock alerts, suppliers and purchase orders",
            "Branches, roles and permissions",
        ],
    },
] as const;

export const faqs = [
    {
        q: "How does the free trial work?",
        a: "Send us a WhatsApp on 073 859 5637. We set up your company with you and you use Fieldio free for 30 days.",
    },
    {
        q: "What happens after the 30 days?",
        a: "If you carry on, you pay the monthly price for your plan. If you don't, your account becomes read-only and nothing is deleted. You can still sign in, see your records and export your books, but you can't add or change anything.",
    },
    {
        q: "What happens when my tech has no signal?",
        a: "The app keeps the jobs it has already loaded on the phone. Actions taken without signal wait and go through when the connection comes back.",
    },
    {
        q: "Can my technicians see our prices?",
        a: "No. Techs add parts and labour from your price book, but they only see items and quantities. Prices and costs stay with the office.",
    },
    {
        q: "Can we do our CoCs in Fieldio?",
        a: "Fieldio keeps your record of the job behind the certificate: test results or geyser checks, photos, the official CoC number and a signature. The official certificate is still issued through the PIRB, or by a registered person for electrical work. You choose who in your team may complete a CoC record.",
    },
    {
        q: "Does it work with Sage or Xero?",
        a: "Fieldio exports invoices, receipts, expenses, customers and job costing in a Sage-ready format, with a reconciliation report. Xero sync is not available yet.",
    },
    {
        q: "How do customers pay?",
        a: "Invoices go out by email with a pay link through PayFast or Stripe. You can also record EFT payments in batches.",
    },
    {
        q: "Is the price per user?",
        a: "No. You pay one flat monthly price for your business. Pick the plan that covers the number of people who need to log in.",
    },
] as const;
