import type { NotificationTemplate, NotificationEvent } from '../notifications/notification-templates';

export type Trade = 'plumbing' | 'electrical';

type JobType = {
    name: string;
    description: string;
    minutes: number;
    priority?: 'MEDIUM' | 'HIGH' | 'EMERGENCY';
    /** The job can't be completed until the trade's CoC record is filled in. */
    coc?: boolean;
    checklist: { label: string; required: boolean }[];
};

type PriceItem = { name: string; type: 'SERVICE' | 'MATERIAL' | 'LABOR'; category: string; unitPrice: number };

export type StarterPack = {
    trade: Trade;
    name: string;
    cocLibraryKey: string;
    jobTypes: JobType[];
    /** Round guide prices in rand, excluding VAT. The company sets its own before quoting. */
    priceBook: PriceItem[];
    messages: Partial<Record<NotificationEvent, NotificationTemplate>>;
};

const must = (label: string) => ({ label, required: true });
const step = (label: string) => ({ label, required: false });
const service = (name: string, unitPrice: number, category = 'Call-outs'): PriceItem => ({ name, type: 'SERVICE', category, unitPrice });
const labour = (name: string, unitPrice: number): PriceItem => ({ name, type: 'LABOR', category: 'Labour', unitPrice });
const part = (category: string, name: string, unitPrice: number): PriceItem => ({ name, type: 'MATERIAL', category, unitPrice });

// Phone-first: these go by WhatsApp or SMS, with email only when there is no number.
// Quote and invoice messages stay on the built-in wording, which goes to email and phone together.
const phoneMessage = (body: string): NotificationTemplate => ({ enabled: true, channel: 'WHATSAPP', subject: '', body });

export const STARTER_PACKS: Record<Trade, StarterPack> = {
    plumbing: {
        trade: 'plumbing',
        name: 'Plumbing',
        cocLibraryKey: 'plumbing-geyser-coc-record',
        jobTypes: [
            {
                name: 'Geyser replacement',
                description: 'Remove the old geyser and fit a new one, with a CoC.',
                minutes: 240,
                priority: 'HIGH',
                coc: true,
                checklist: [
                    must('Power to the geyser is off and locked out'),
                    must('Water is off and the old geyser is drained'),
                    must('Tested for leaks under pressure'),
                    step('Old geyser removed from site'),
                    step('Customer shown the isolating valve and thermostat setting'),
                ],
            },
            {
                name: 'Geyser repair',
                description: 'Valves, element or thermostat on an existing geyser, with a CoC.',
                minutes: 120,
                priority: 'HIGH',
                coc: true,
                checklist: [
                    must('Power to the geyser is off and locked out'),
                    must('Faulty part found and replaced'),
                    must('Tested for leaks under pressure'),
                ],
            },
            {
                name: 'New geyser, solar or heat pump installation',
                description: 'A new hot water installation, with a CoC.',
                minutes: 480,
                coc: true,
                checklist: [
                    must('Position and support agreed with the customer'),
                    must('Overflow and discharge pipes run to the outside'),
                    must('Tested for leaks under pressure'),
                    step('Customer shown how to use the system'),
                ],
            },
            {
                name: 'Blocked drain',
                description: 'Clear a blocked drain, sink, toilet or sewer line.',
                minutes: 90,
                priority: 'HIGH',
                checklist: [must('Drain running clear after a flow test'), step('Cause of the blockage noted'), step('Area washed down')],
            },
            {
                name: 'Burst or leaking pipe',
                description: 'Find and repair a burst or leaking water pipe.',
                minutes: 120,
                priority: 'EMERGENCY',
                checklist: [must('Water isolated'), must('Repair tested under pressure'), step('Water meter checked after the repair')],
            },
            {
                name: 'Tap, mixer or toilet repair',
                description: 'Repair or replace taps, mixers, cisterns and toilets.',
                minutes: 60,
                checklist: [must('Tested with no leaks'), step('Area left clean')],
            },
            {
                name: 'Leak detection',
                description: 'Find a hidden leak and report on it.',
                minutes: 120,
                checklist: [must('Meter test done'), step('Leak position marked and photographed'), step('Repair quote requested')],
            },
        ],
        priceBook: [
            service('Call-out fee', 650),
            service('After-hours call-out fee', 1200),
            labour('Plumber, per hour', 550),
            labour('Assistant, per hour', 250),
            service('Geyser replacement labour', 3500, 'Geysers'),
            service('Plumbing CoC', 650, 'Certificates'),
            part('Geysers', 'Geyser 100 L', 6500),
            part('Geysers', 'Geyser 150 L', 7500),
            part('Geysers', 'Geyser 200 L', 9000),
            part('Geysers', 'Drip tray', 400),
            part('Geysers', 'Pressure control valve 400 kPa', 950),
            part('Geysers', 'T&P safety valve', 650),
            part('Geysers', 'Vacuum breaker', 180),
            part('Geysers', 'Geyser element 3 kW', 450),
            part('Geysers', 'Geyser thermostat', 350),
            service('Drain unblocking', 950, 'Drains'),
            service('High-pressure drain jetting', 2200, 'Drains'),
            service('Leak detection', 1500, 'Leaks'),
            part('Fittings', 'Cistern repair kit', 280),
            part('Fittings', 'Angle valve', 160),
            part('Fittings', 'Flexible connector', 110),
        ],
        messages: {
            JOB_BOOKED: phoneMessage(
                'Hi {{customerName}}, your plumber from {{companyName}} is booked for {{jobDate}}. ' +
                    'Please make sure someone is there and we can reach the main stopcock. Phone us if the time does not suit you.',
            ),
            TECH_EN_ROUTE: phoneMessage('Hi {{customerName}}, {{technicianName}} from {{companyName}} is on the way.'),
            JOB_COMPLETED: phoneMessage(
                'Hi {{customerName}}, your plumbing job (ref {{reference}}) is done. ' +
                    'If the work needs a Certificate of Compliance, we will send it to you separately. ' +
                    'Thank you for choosing {{companyName}}.',
            ),
        },
    },
    electrical: {
        trade: 'electrical',
        name: 'Electrical',
        cocLibraryKey: 'electrical-coc-record',
        jobTypes: [
            {
                name: 'Electrical CoC inspection',
                description: 'Inspect and test an installation and issue the CoC.',
                minutes: 180,
                coc: true,
                checklist: [
                    must('Safe isolation proven before testing'),
                    must('All circuits tested and results recorded'),
                    step('Faults listed and photographed'),
                    step('Repair quote requested if anything failed'),
                ],
            },
            {
                name: 'DB board replacement or upgrade',
                description: 'Replace or upgrade a distribution board, with a CoC.',
                minutes: 360,
                coc: true,
                checklist: [
                    must('Supply isolated and proven dead'),
                    must('Earth leakage tested'),
                    must('Circuits labelled'),
                    step('Customer shown the main switch and earth leakage test button'),
                ],
            },
            {
                name: 'New circuit or plug points',
                description: 'Add a circuit, plug points or a stove or geyser supply, with a CoC.',
                minutes: 240,
                coc: true,
                checklist: [
                    must('Supply isolated and proven dead'),
                    must('Polarity and earth continuity tested'),
                    must('New circuit labelled on the DB board'),
                ],
            },
            {
                name: 'Inverter or solar installation',
                description: 'Install an inverter, batteries or solar panels, with a CoC.',
                minutes: 480,
                coc: true,
                checklist: [
                    must('Supply isolated and proven dead'),
                    must('Changeover and earthing tested'),
                    must('Warning labels fitted'),
                    step('Customer shown how to shut the system down'),
                ],
            },
            {
                name: 'Fault finding and repair',
                description: 'Trace and repair an electrical fault.',
                minutes: 120,
                priority: 'HIGH',
                checklist: [must('Safe isolation proven before work'), must('Repair tested'), step('Cause of the fault noted')],
            },
            {
                name: 'No power (emergency)',
                description: 'Restore power to a property without supply.',
                minutes: 90,
                priority: 'EMERGENCY',
                checklist: [step('Municipal supply checked'), must('Repair tested'), step('Cause of the fault noted')],
            },
            {
                name: 'Replace lights, plugs or switches',
                description: 'Like-for-like replacement of fittings.',
                minutes: 90,
                checklist: [must('Safe isolation proven before work'), must('Tested and working'), step('Area left clean')],
            },
        ],
        priceBook: [
            service('Call-out fee', 650),
            service('After-hours call-out fee', 1200),
            labour('Electrician, per hour', 550),
            labour('Assistant, per hour', 250),
            service('Electrical CoC inspection and certificate', 1800, 'Certificates'),
            service('DB board replacement labour', 3500, 'DB boards'),
            part('DB boards', 'DB board 12-way', 950),
            part('DB boards', 'Circuit breaker 20 A', 120),
            part('DB boards', 'Circuit breaker 60 A main switch', 320),
            part('DB boards', 'Earth leakage unit 63 A 30 mA', 950),
            part('DB boards', 'Surge protection device', 1100),
            part('Cable', 'Cable 1.5 mm² twin and earth, per metre', 22),
            part('Cable', 'Cable 2.5 mm² twin and earth, per metre', 32),
            part('Cable', 'Cable 6 mm² twin and earth, per metre', 75),
            part('Fittings', 'Double plug socket', 180),
            part('Fittings', 'Light switch', 95),
            part('Fittings', 'LED downlight', 140),
            part('Fittings', 'Stove isolator', 280),
            part('Fittings', 'Geyser isolator', 220),
            part('Fittings', 'Earth spike 1.2 m', 260),
        ],
        messages: {
            JOB_BOOKED: phoneMessage(
                'Hi {{customerName}}, your electrician from {{companyName}} is booked for {{jobDate}}. ' +
                    'Please make sure someone is there and we can reach the DB board. The power may be off while we work. ' +
                    'Phone us if the time does not suit you.',
            ),
            TECH_EN_ROUTE: phoneMessage('Hi {{customerName}}, {{technicianName}} from {{companyName}} is on the way.'),
            JOB_COMPLETED: phoneMessage(
                'Hi {{customerName}}, your electrical job (ref {{reference}}) is done. ' +
                    'If the work needs a Certificate of Compliance, we will send it to you separately. ' +
                    'Thank you for choosing {{companyName}}.',
            ),
        },
    },
};
