import type { Faq } from "./content";
import type { Shot } from "./features";

export type TradePage = {
    slug: string;
    name: string;
    title: string;
    description: string;
    h1: string;
    intro: string;
    shot: Shot;
    day: { title: string; body: string; href: string }[];
    pack: { title: string; body: string; items: string[] };
    faqs: Faq[];
    guide?: string;
};

const packNote = "Add the pack when you start, then change anything you like. Prices in it are only a guide, so set your own before you quote.";

export const tradePages: TradePage[] = [
    {
        slug: "plumbers",
        name: "Plumbers",
        title: "Job management software for plumbers in South Africa | Fieldio",
        description: "Run geyser jobs, blocked drains and burst pipes from one place. Scheduling, plumbing CoC records, quotes and invoices, with a ready-made plumbing pack.",
        h1: "Software for plumbing firms with more calls than hands",
        intro: "Geysers, drains and burst pipes don't wait their turn. Fieldio gets the right plumber moving, keeps the CoC record with the job and has the invoice ready to send the same day.",
        shot: { name: "phone-tech-job-card", alt: "Plumbing job card on the technician app." },
        day: [
            { title: "The burst pipe at 7am", body: "Log it as an emergency and it goes to the top of the Today board. See who is closest to free and send them.", href: "/features/scheduling" },
            { title: "The geyser replacement", body: "The checklist covers isolating the power, the pressure test and the photos to take. The job won't close without the CoC record.", href: "/features/coc-and-forms" },
            { title: "The parts off the van", body: "Your plumber adds the valve and vacuum breakers from the price book. The van's stock goes down and the parts land on the invoice.", href: "/features/reports-and-stock" },
            { title: "The invoice", body: "The finished job is in the ready-to-invoice queue before the van is back. Email it with a pay link.", href: "/features/quotes-and-invoices" },
        ],
        pack: {
            title: "Start with the plumbing pack",
            body: packNote,
            items: [
                "Geyser replacement, repair and new installation",
                "Blocked drain",
                "Burst or leaking pipe",
                "Taps, mixers and toilets",
                "Leak detection",
                "Geyser CoC record with required photos",
                "Starter price book: call-outs, labour, geysers, valves and fittings",
                "Customer messages written for plumbing jobs",
            ],
        },
        faqs: [
            { q: "Does Fieldio replace the PIRB certificate?", a: "No. Your licensed plumber still issues the CoC through the PIRB. Fieldio keeps your record behind it, with the PIRB number, checks, photos and signature." },
            { q: "Can I keep my price book away from my plumbers?", a: "Yes. Techs pick items and quantities. They never see your prices or costs." },
        ],
        guide: "/guides/plumbing-coc",
    },
    {
        slug: "electricians",
        name: "Electricians",
        title: "Job management software for electricians in South Africa | Fieldio",
        description: "Book CoC inspections, record test results on a phone, quote the repairs and invoice. Includes a ready-made electrical pack with job types and price book.",
        h1: "Software for electricians who are tired of rewriting test results",
        intro: "Record the tests once, on site. The results stay with the job, the repair quote goes out from the same visit, and the record is there when the house is sold.",
        shot: { name: "phone-tech-customer-signature", alt: "Customer signature captured on the technician app." },
        day: [
            { title: "The CoC inspection", body: "Work through the DB board, each circuit and the earthing on your phone. Photograph the faults as you find them.", href: "/features/coc-and-forms" },
            { title: "The repairs it needs", body: "Ask the office for a quote from the job. The customer approves it on their phone and you book the return visit.", href: "/features/quotes-and-invoices" },
            { title: "No power at 6pm", body: "Log the emergency, see who is still on the road and send them the address with one-tap navigation.", href: "/features/scheduling" },
            { title: "The agent who needs last year's CoC", body: "Search the register by address and email the PDF.", href: "/features/coc-and-forms" },
        ],
        pack: {
            title: "Start with the electrical pack",
            body: packNote,
            items: [
                "Electrical CoC inspection",
                "DB board replacement or upgrade",
                "New circuits and plug points",
                "Inverter or solar installation",
                "Fault finding and no-power emergencies",
                "Lights, plugs and switches",
                "CoC record based on SANS 10142-1",
                "Starter price book and customer messages",
            ],
        },
        faqs: [
            { q: "Can anyone in my team complete a CoC record?", a: "Only the people you allow. Give the permission to your registered person and leave it off for everyone else." },
            { q: "Does Fieldio issue the official electrical CoC?", a: "No. Your registered person issues it with its test report. Fieldio stores your firm's record of the tests and the official serial number." },
        ],
        guide: "/guides/electrical-coc",
    },
    {
        slug: "solar-installers",
        name: "Solar installers",
        title: "Job management software for solar installers | Fieldio",
        description: "Quote solar and inverter jobs with options and deposits, schedule crews over several days, and keep photos, CoC records and sign-off with the job.",
        h1: "Software for solar firms, from the site visit to the sign-off",
        intro: "A solar job has a big quote, a deposit, a crew and a long list of things to prove afterwards. Keep all of it on one job.",
        shot: { name: "phone-office-quote-detail", alt: "Quote with line items on a phone." },
        day: [
            { title: "Three sizes, one quote", body: "Offer a good, better and best system. The customer picks one and approves it on their phone.", href: "/features/quotes-and-invoices" },
            { title: "The deposit", body: "Ask for a deposit with the quote, so the panels are paid for before you order them.", href: "/features/quotes-and-invoices" },
            { title: "The crew on the roof", body: "Put the whole crew on the job. Each person sees it on their phone, with the address and the checklist.", href: "/features/scheduling" },
            { title: "Proof of the work", body: "Photos, test results and the customer's signature stay on the job for the day a warranty question comes in.", href: "/features/technician-app" },
        ],
        pack: {
            title: "What is ready for solar",
            body: "Solar firms start from the electrical pack. There is no separate solar pack yet, so we help you add your own job types and prices.",
            items: [
                "Inverter or solar installation job type with a checklist",
                "Electrical CoC record",
                "Quote options and deposits",
                "Equipment kept against each address",
                "Warranty claims, if you switch them on",
                "Your own handover form, built with you",
            ],
        },
        faqs: [
            { q: "Can one job run over several days?", a: "Yes. Group the visits for a bigger installation in a project, and schedule each day for the crew." },
            { q: "Does Fieldio design the solar system?", a: "No. Use your design tool for sizing, then attach the design to the job and quote it in Fieldio." },
        ],
        guide: "/guides/how-to-quote-a-job",
    },
    {
        slug: "air-conditioning",
        name: "Air conditioning",
        title: "Job management software for air-con and refrigeration | Fieldio",
        description: "Track every unit you service, book repeat maintenance, and give technicians their checklists and customer history on a phone.",
        h1: "Software for air-con firms that live on repeat services",
        intro: "The money is in the service you do every six months, if someone remembers to book it. Fieldio creates the next visit and shows the tech which unit they are standing in front of.",
        shot: { name: "phone-tech-week-schedule", alt: "A technician's week schedule on the app." },
        day: [
            { title: "The services due this month", body: "Set up a service plan for each customer and the visits are created for you, ready to schedule.", href: "/features/scheduling" },
            { title: "Which unit is it?", body: "Keep each unit against its address, with make, model and serial number, so the tech arrives knowing what is there.", href: "/features/customers" },
            { title: "The service itself", body: "Your own checklist, readings and photos, filled in on the phone and signed by the customer.", href: "/features/coc-and-forms" },
            { title: "The part that failed", body: "The tech asks for a quote from site. The office prices it and the customer approves it online.", href: "/features/quotes-and-invoices" },
        ],
        pack: {
            title: "What we set up with you",
            body: "There is no ready-made air-con pack yet. During the trial we help you build these for the work you do.",
            items: [
                "Your job types: installation, service, repair and gas top-up",
                "A service checklist with required items",
                "A readings form",
                "Your price book, imported from a spreadsheet",
                "Service plans for your regular customers",
            ],
        },
        faqs: [
            { q: "Can I store units for a building with many offices?", a: "Yes. A customer can have several addresses, and each address can have as many units as you need." },
            { q: "Can the tech see what was done last time?", a: "Yes. The customer's job history is kept with the address." },
        ],
        guide: "/guides/digital-job-cards",
    },
    {
        slug: "property-maintenance",
        name: "Property maintenance",
        title: "Property maintenance job management software | Fieldio",
        description: "Handle small jobs across many sites. Log requests, send the right person, keep photos as proof and bill each customer with a clear record.",
        h1: "Software for maintenance teams with fifty small jobs a week",
        intro: "A dripping tap here, a gate motor there. Small jobs get lost easily and get billed late. Fieldio gives each one an address, an owner and an end.",
        shot: { name: "phone-office-jobs-list", alt: "Jobs list on a phone with status filters." },
        day: [
            { title: "Requests from everywhere", body: "Tenants and managers use your booking page, or the office logs the call. It all lands in one list.", href: "/features/customers" },
            { title: "Who is nearby?", body: "See the day on the board and add the small job to someone already in the area.", href: "/features/scheduling" },
            { title: "Proof it was done", body: "Before and after photos and a signature go on the job, so nobody has to take your word for it.", href: "/features/technician-app" },
            { title: "Month end", body: "Invoice finished jobs in a batch, and send each customer a statement.", href: "/features/quotes-and-invoices" },
        ],
        pack: {
            title: "What we set up with you",
            body: "Maintenance firms do a bit of everything. Take the plumbing and electrical packs, then add your own job types with us.",
            items: [
                "Plumbing and electrical job types",
                "Your own job types and checklists",
                "Several sites for each customer",
                "Repeat visits on a schedule",
                "Subcontractors, if you switch them on",
            ],
        },
        faqs: [
            { q: "Can a body corporate or agent be the customer?", a: "Yes. They are the customer, and each building or unit is an address under them." },
            { q: "Can I send work to a subcontractor?", a: "Yes. Switch on the subcontractors module to keep their details and assign work." },
        ],
        guide: "/guides/get-paid-on-time",
    },
];
