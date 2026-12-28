export type NavLink = { href: string; label: string; blurb: string };

export const featureLinks: NavLink[] = [
    { href: "/features/scheduling", label: "Scheduling and dispatch", blurb: "Plan every van's day on one board" },
    { href: "/features/technician-app", label: "Technician app", blurb: "Jobs, photos and sign-off on a phone" },
    { href: "/features/quotes-and-invoices", label: "Quotes and invoices", blurb: "Quote, invoice and chase payment" },
    { href: "/features/coc-and-forms", label: "CoCs and forms", blurb: "Every certificate, easy to find" },
    { href: "/features/customers", label: "Customers and bookings", blurb: "Portal, booking page and history" },
    { href: "/features/reports-and-stock", label: "Reports and stock", blurb: "Job profit, van stock and Sage exports" },
];

export const tradeLinks: NavLink[] = [
    { href: "/trades/plumbers", label: "Plumbers", blurb: "Geysers, drains, leaks and CoCs" },
    { href: "/trades/electricians", label: "Electricians", blurb: "CoC inspections, DB boards and faults" },
    { href: "/trades/solar-installers", label: "Solar installers", blurb: "Big quotes, deposits and crews" },
    { href: "/trades/air-conditioning", label: "Air conditioning", blurb: "Units, sites and repeat services" },
    { href: "/trades/property-maintenance", label: "Property maintenance", blurb: "Many sites, small jobs, one record" },
];

export const guideLinks: NavLink[] = [
    { href: "/guides/how-to-quote-a-job", label: "How to quote a job", blurb: "What to put on a quote, and why the customer must approve it before you start." },
    { href: "/guides/tax-invoice-south-africa", label: "What a tax invoice must show", blurb: "The SARS list, the R5,000 rule, and who has to charge VAT." },
    { href: "/guides/electrical-coc", label: "Electrical CoCs explained", blurb: "Who may issue one, when it is needed and the two-year rule for property sales." },
    { href: "/guides/plumbing-coc", label: "Plumbing CoCs explained", blurb: "Who issues a PIRB CoC, for which work, and what to keep." },
    { href: "/guides/get-paid-on-time", label: "How to get paid on time", blurb: "Deposits, same-day invoices and a reminder routine you can copy." },
    { href: "/guides/digital-job-cards", label: "Moving off paper job cards", blurb: "What a job card needs, and how to switch without stopping work." },
];

export const toolLinks: NavLink[] = [
    { href: "/free-quote-maker", label: "Free quote maker", blurb: "Make a PDF quote in rand" },
    { href: "/hourly-rate-calculator", label: "Hourly rate calculator", blurb: "Work out your rate and call-out fee" },
];

export const companyLinks = [
    { href: "/getting-started", label: "Getting started" },
    { href: "/contact", label: "Contact" },
    { href: "/your-data", label: "Your data and POPIA" },
    { href: "/privacy", label: "Privacy" },
    { href: "/terms", label: "Terms" },
];

export const SITE_PAGES = [
    "/",
    "/features",
    ...featureLinks.map((l) => l.href),
    "/trades",
    ...tradeLinks.map((l) => l.href),
    "/pricing",
    "/compare",
    "/guides",
    ...guideLinks.map((l) => l.href),
    ...toolLinks.map((l) => l.href),
    ...companyLinks.map((l) => l.href),
];
