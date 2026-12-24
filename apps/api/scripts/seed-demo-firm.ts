/**
 * Adds a made-up plumbing firm to a LOCAL database, for demos and screenshots.
 *
 *   npm run seed:demo-firm --workspace=api
 *
 * Only adds: other companies are never touched, and it stops if the firm is
 * already there. Everything in it is invented: ".test" emails and "000" phone
 * numbers can't reach anyone, and customer messages are switched off.
 */
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import sharp from 'sharp';
import { prisma } from '@fieldio/database';
import { checkSeedTarget, resolveDatabaseUrl } from '../../../packages/database/prisma/seed-guard';
import { authService } from '../src/modules/auth/auth.service';
import { mergeCompanySettings } from '../src/modules/company/company-settings';
import { creditNotesService } from '../src/modules/credit-notes/credit-notes.service';
import { withMeta } from '../src/modules/digital-forms/submission-meta';
import { estimateService } from '../src/modules/estimates/estimates.service';
import { invoiceService } from '../src/modules/invoices/invoices.service';
import { newTrial } from '../src/modules/plans/plan';
import { starterPackService } from '../src/modules/starter-pack/starter-pack.service';

const FIRM = 'Drupkraan Plumbing (DEMO)';
const DOMAIN = 'drupkraan-demo.test';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Line = [item: string, quantity: number, name?: string];
type Bill = 'paid' | 'part' | 'sent' | 'overdue' | 'draft' | 'credited';
type Who = 'kobus' | 'lindiwe' | 'yusuf';
type PastJob = {
    ago: number;
    hour: number;
    who: Who;
    customer: string;
    type: string;
    title?: string;
    lines: Line[];
    bill?: Bill;
    paidBy?: 'EFT' | 'CASH' | 'CARD';
    coc?: 'valid' | 'reissued';
};

const callOut: Line = ['Call-out fee', 1];
const labour = (hours: number): Line => ['Plumber, per hour', hours];
const geyser = (litres: 100 | 150 | 200): Line[] => [
    [`Geyser ${litres} L`, 1],
    ['Geyser replacement labour', 1],
    ['Drip tray', 1],
    ['Pressure control valve 400 kPa', 1],
    ['T&P safety valve', 1],
    ['Vacuum breaker', 2],
    ['Plumbing CoC', 1],
];

const CUSTOMERS: Record<string, { name: string; contact?: string; type?: 'COMMERCIAL' | 'BODY_CORPORATE'; street: string; suburb: string; terms?: number; note?: string }> = {
    abrahams: { name: 'Fatima Abrahams', street: '14 Voorbeeld Street', suburb: 'Fonteinrand' },
    botes: { name: 'Hennie Botes', street: '3 Sample Lane', suburb: 'Kraanvlei', note: 'Dogs in the yard. Phone from the gate.' },
    cele: { name: 'Nokuthula Cele', street: '27 Example Avenue', suburb: 'Fonteinrand' },
    dutoit: { name: 'Marlene du Toit', street: '8 Voorbeeld Street', suburb: 'Fonteinrand' },
    govender: { name: 'Prakash Govender', street: '61 Pretend Road', suburb: 'Lekkerwater' },
    khoza: { name: 'Sibusiso Khoza', street: '19 Sample Lane', suburb: 'Kraanvlei' },
    molefe: { name: 'Refilwe Molefe', street: '5 Example Avenue', suburb: 'Fonteinrand' },
    peters: { name: 'Gavin Peters', street: '42 Pretend Road', suburb: 'Lekkerwater' },
    bakery: { name: 'Krummel Bakery (demo)', contact: 'Anel Visagie', type: 'COMMERCIAL', street: '1 Mock Square', suburb: 'Lekkerwater', terms: 30 },
    creche: { name: 'Klein Druppels Creche (demo)', contact: 'Zodwa Mabena', type: 'COMMERCIAL', street: '9 Mock Square', suburb: 'Lekkerwater', terms: 30 },
    flats: { name: 'Blikdak Court Body Corporate (demo)', contact: 'Trevor Jacobs', type: 'BODY_CORPORATE', street: '100 Example Avenue', suburb: 'Fonteinrand', terms: 30, note: 'Invoices go to the managing agent.' },
    guesthouse: { name: 'Nagrus Guest House (demo)', contact: 'Ilse Fourie', type: 'COMMERCIAL', street: '22 Sample Lane', suburb: 'Kraanvlei', terms: 14 },
};

const PAST: PastJob[] = [
    { ago: 44, hour: 8, who: 'kobus', customer: 'abrahams', type: 'Geyser replacement', lines: [callOut, ...geyser(150)], bill: 'paid', coc: 'valid' },
    { ago: 42, hour: 10, who: 'yusuf', customer: 'bakery', type: 'Blocked drain', title: 'Blocked grease line in the kitchen', lines: [callOut, ['High-pressure drain jetting', 1], labour(1)], bill: 'overdue' },
    { ago: 40, hour: 9, who: 'lindiwe', customer: 'peters', type: 'Tap, mixer or toilet repair', lines: [callOut, labour(1), ['Cistern repair kit', 1]], bill: 'paid', paidBy: 'CARD' },
    { ago: 37, hour: 8, who: 'kobus', customer: 'flats', type: 'Geyser replacement', title: 'Geyser replacement, flat 12', lines: [callOut, ...geyser(100)], bill: 'paid', coc: 'valid' },
    { ago: 35, hour: 13, who: 'yusuf', customer: 'khoza', type: 'Burst or leaking pipe', lines: [callOut, labour(2.5), ['Angle valve', 1], ['Flexible connector', 2]], bill: 'paid', paidBy: 'CASH' },
    { ago: 32, hour: 8, who: 'lindiwe', customer: 'guesthouse', type: 'Geyser repair', lines: [callOut, ['Geyser element 3 kW', 1], ['Geyser thermostat', 1], labour(1.5), ['Plumbing CoC', 1]], bill: 'paid', coc: 'valid' },
    { ago: 30, hour: 11, who: 'yusuf', customer: 'cele', type: 'Leak detection', lines: [callOut, ['Leak detection', 1]], bill: 'paid' },
    { ago: 27, hour: 8, who: 'kobus', customer: 'govender', type: 'Geyser replacement', lines: [callOut, ...geyser(200)], bill: 'part', coc: 'reissued' },
    { ago: 25, hour: 14, who: 'lindiwe', customer: 'dutoit', type: 'Tap, mixer or toilet repair', title: 'Kitchen mixer dripping', lines: [callOut, labour(1), ['Flexible connector', 2]], bill: 'paid', paidBy: 'CARD' },
    { ago: 23, hour: 9, who: 'yusuf', customer: 'flats', type: 'Blocked drain', title: 'Main sewer line blocked', lines: [callOut, ['High-pressure drain jetting', 2], labour(2)], bill: 'overdue' },
    { ago: 20, hour: 8, who: 'kobus', customer: 'botes', type: 'Geyser repair', lines: [callOut, ['T&P safety valve', 1], ['Pressure control valve 400 kPa', 1], labour(2), ['Plumbing CoC', 1]], bill: 'paid', coc: 'valid' },
    { ago: 18, hour: 10, who: 'lindiwe', customer: 'creche', type: 'Tap, mixer or toilet repair', title: 'Three cisterns running', lines: [callOut, labour(2), ['Cistern repair kit', 3]], bill: 'credited' },
    { ago: 15, hour: 8, who: 'kobus', customer: 'molefe', type: 'Geyser replacement', lines: [callOut, ...geyser(150)], bill: 'overdue', coc: 'valid' },
    { ago: 13, hour: 19, who: 'yusuf', customer: 'peters', type: 'Burst or leaking pipe', title: 'Burst pipe, after hours', lines: [['After-hours call-out fee', 1], labour(2), ['Angle valve', 1]], bill: 'paid', paidBy: 'CARD' },
    { ago: 10, hour: 9, who: 'lindiwe', customer: 'guesthouse', type: 'Blocked drain', title: 'Shower drain slow, room 4', lines: [callOut, ['Drain unblocking', 1]], bill: 'sent' },
    { ago: 8, hour: 8, who: 'kobus', customer: 'khoza', type: 'Geyser repair', lines: [callOut, ['Geyser thermostat', 1], labour(1), ['Plumbing CoC', 1]], bill: 'paid', coc: 'valid' },
    { ago: 6, hour: 10, who: 'yusuf', customer: 'bakery', type: 'Tap, mixer or toilet repair', title: 'Prep sink tap replaced', lines: [callOut, labour(1.5), ['Angle valve', 2], ['Flexible connector', 2]], bill: 'sent' },
    { ago: 4, hour: 8, who: 'kobus', customer: 'dutoit', type: 'Geyser replacement', lines: [callOut, ...geyser(150)], bill: 'sent', coc: 'valid' },
    { ago: 3, hour: 13, who: 'lindiwe', customer: 'cele', type: 'Burst or leaking pipe', title: 'Garden pipe repair after leak test', lines: [callOut, labour(2), ['Flexible connector', 1]], bill: 'draft' },
    { ago: 2, hour: 9, who: 'yusuf', customer: 'abrahams', type: 'Blocked drain', lines: [callOut, ['Drain unblocking', 1]] },
    { ago: 1, hour: 11, who: 'kobus', customer: 'flats', type: 'Geyser repair', title: 'No hot water, flat 7', lines: [callOut, ['Geyser element 3 kW', 1], labour(1.5), ['Plumbing CoC', 1]], coc: 'valid' },
];

const AHEAD: { days: number; hour: number; who?: Who; customer: string; type: string; title?: string; lines: Line[] }[] = [
    { days: 1, hour: 8, who: 'kobus', customer: 'peters', type: 'Geyser repair', title: 'Geyser overflow dripping', lines: [callOut] },
    { days: 1, hour: 10, who: 'lindiwe', customer: 'botes', type: 'Tap, mixer or toilet repair', lines: [callOut] },
    { days: 2, hour: 9, who: 'yusuf', customer: 'creche', type: 'Blocked drain', lines: [callOut, ['Drain unblocking', 1]] },
    { days: 3, hour: 9, customer: 'molefe', type: 'Leak detection', title: 'High water bill, find the leak', lines: [callOut, ['Leak detection', 1]] },
];

const GEYSERS: Record<number, [make: string, model: string]> = { 100: ['Voorbeeld', 'V100'], 150: ['Voorbeeld', 'V150'], 200: ['Voorbeeld', 'V200'] };

/** South Africa has no daylight saving, so +02:00 is always right. */
function sast(day: Date, hour: number): Date {
    return new Date(`${new Date(day.getTime() + 2 * HOUR).toISOString().slice(0, 10)}T${String(hour).padStart(2, '0')}:00:00+02:00`);
}

/** The date `count` calendar days away, moved off a Sunday. */
function dayFrom(now: Date, count: number): Date {
    const day = sast(new Date(now.getTime() + count * DAY), 12);
    return day.getUTCDay() === 0 ? new Date(day.getTime() + (count < 0 ? -DAY : DAY)) : day;
}

async function assertLocalDatabase() {
    const url = process.env.DATABASE_URL || resolveDatabaseUrl();
    // The wipe override is left out on purpose: this script has no reason to run anywhere but locally.
    const target = checkSeedTarget({ NODE_ENV: process.env.NODE_ENV, DATABASE_URL: url });
    if ('reason' in target) throw new Error(`Refusing to add the demo firm: ${target.reason}`);
    const [row] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
    if (row.name !== target.dbName) throw new Error(`Refusing to add the demo firm: connected to "${row.name}", not "${target.dbName}"`);
    console.log(`Adding the demo firm to ${target.host}/${target.dbName}`);
}

async function signature(name: string): Promise<string> {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="110"><rect width="360" height="110" fill="#fff"/><text x="16" y="66" font-family="cursive" font-style="italic" font-size="34" fill="#1b2a41">${name}</text><text x="16" y="98" font-family="sans-serif" font-size="13" fill="#8a94a3">Demo signature</text></svg>`;
    return `data:image/png;base64,${(await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')}`;
}

let started = false;

async function main() {
    await assertLocalDatabase();
    const ownerEmail = `owner@${DOMAIN}`;
    if (await prisma.user.findUnique({ where: { email: ownerEmail } })) {
        throw new Error(`${FIRM} is already in this database. Nothing was changed.`);
    }

    const now = new Date();
    const password = `Demo1${randomBytes(6).toString('hex')}`;
    const { company, user: owner } = await authService.register(
        { companyName: FIRM, email: ownerEmail, password, firstName: 'Riaan', lastName: 'Druppel' },
        newTrial('TEAM', 365),
    );
    started = true;
    const companyId = company.id;
    await starterPackService.apply(companyId, 'plumbing');
    const { settings } = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    await prisma.company.update({
        where: { id: companyId },
        data: {
            createdAt: new Date(now.getTime() - 60 * DAY),
            settings: mergeCompanySettings({ ...(settings as object), onboardingComplete: true }, {
                notifications: { enabled: false },
                contact: { phone: '000 555 0100', email: `hello@${DOMAIN}`, address: '7 Mock Square, Lekkerwater, Demo Town, 0000' },
                billing: {
                    taxNumber: '4000000000',
                    companyRegistrationNumber: '0000/000000/00',
                    eftDetails: { bankName: 'Example Bank (demo)', accountName: 'Drupkraan Plumbing DEMO', accountNumber: '0000000000', branchCode: '000000' },
                },
            } as never) as never,
        },
    });

    const passwordHash = await bcrypt.hash(password, 10);
    const person = (key: string, firstName: string, lastName: string, role: 'OFFICE' | 'TECHNICIAN', extra: object = {}) =>
        prisma.user.create({ data: { companyId, email: `${key}@${DOMAIN}`, passwordHash, firstName, lastName, role, status: 'ACTIVE', ...extra } });
    await person('office', 'Thandeka', 'Reën', 'OFFICE');
    const techs = {
        kobus: await person('kobus', 'Kobus', 'Klep', 'TECHNICIAN', { hourlyCost: 230, permissions: { canIssueCoC: true }, skills: ['Geysers', 'CoC'] }),
        lindiwe: await person('lindiwe', 'Lindiwe', 'Moersleutel', 'TECHNICIAN', { hourlyCost: 220, permissions: { canIssueCoC: true }, skills: ['Geysers', 'Taps and toilets', 'CoC'] }),
        yusuf: await person('yusuf', 'Yusuf', 'Pyp', 'TECHNICIAN', { hourlyCost: 170, skills: ['Drains', 'Leaks'] }),
    };

    const customers: Record<string, { id: string; propertyId: string; name: string }> = {};
    for (const [index, [key, c]] of Object.entries(CUSTOMERS).entries()) {
        const row = await prisma.customer.create({
            data: {
                companyId,
                name: c.name,
                contactPerson: c.contact ?? null,
                email: `${key}@customers.${DOMAIN}`,
                phone: `000 555 02${String(index + 1).padStart(2, '0')}`,
                customerType: c.type ?? 'RESIDENTIAL',
                paymentTermsDays: c.terms ?? null,
                notes: c.note ?? null,
                leadStage: 'WON',
                createdAt: new Date(now.getTime() - 50 * DAY),
                properties: { create: { companyId, addressLine1: c.street, addressLine2: c.suburb, city: 'Demo Town', state: 'Demo Province', zip: '0000' } },
            },
            include: { properties: true },
        });
        customers[key] = { id: row.id, propertyId: row.properties[0].id, name: c.contact ?? c.name };
    }

    const jobTypes = new Map((await prisma.jobTemplate.findMany({ where: { companyId } })).map((t) => [t.name, t]));
    const prices = new Map((await prisma.priceBookItem.findMany({ where: { companyId } })).map((p) => [p.name, p]));
    const cocForm = await prisma.digitalFormTemplate.findFirstOrThrow({ where: { companyId } });

    const lineData = (lines: Line[]) =>
        lines.map(([item, quantity]) => {
            const price = prices.get(item);
            if (!price) throw new Error(`"${item}" is not in the plumbing price book`);
            const unitPrice = Number(price.unitPrice);
            return {
                name: item,
                quantity,
                unitPrice,
                total: Math.round(unitPrice * quantity * 100) / 100,
                type: price.type,
                unitCost: price.type === 'MATERIAL' ? Math.round(unitPrice * 0.7) : null,
                priceBookItemId: price.id,
            };
        });

    async function addJob(input: {
        customer: string;
        type: string;
        title?: string;
        lines: Line[];
        who?: Who;
        start: Date;
        status: 'REQUESTED' | 'ASSIGNED' | 'ON_SITE' | 'COMPLETED';
        createdAt: Date;
        workedHours?: number;
    }) {
        const type = jobTypes.get(input.type);
        if (!type) throw new Error(`"${input.type}" is not a plumbing job type`);
        const { id: customerId, propertyId } = customers[input.customer];
        const done = input.status === 'COMPLETED';
        const minutes = type.defaultDurationMin ?? 60;
        const end = new Date(input.start.getTime() + (input.workedHours ?? minutes / 60) * HOUR);
        const checklist = (type.defaultChecklist ?? []) as { label: string; required?: boolean }[];
        const job = await prisma.job.create({
            data: {
                companyId, customerId, propertyId,
                templateId: type.id,
                techId: input.who ? techs[input.who].id : null,
                title: input.title ?? input.type,
                description: type.description,
                priority: type.defaultPriority,
                status: input.status,
                scheduledStart: input.start,
                scheduledEnd: new Date(input.start.getTime() + minutes * 60_000),
                actualStart: done || input.status === 'ON_SITE' ? input.start : null,
                actualEnd: done ? end : null,
                createdAt: input.createdAt,
                lineItems: { create: lineData(input.lines) },
                checklist: {
                    create: checklist.map((c, position) => ({ label: c.label, required: Boolean(c.required), position, isCompleted: done, completedAt: done ? end : null })),
                },
                ...(done ? { signatures: { create: { signerName: customers[input.customer].name, signatureDataUrl: await signature(customers[input.customer].name), signedAt: end } } } : {}),
            },
        });
        if (input.who && (done || input.status === 'ON_SITE')) {
            const userId = techs[input.who].id;
            const left = new Date(input.start.getTime() - 25 * 60_000);
            await prisma.timeEntry.createMany({
                data: [
                    { companyId, userId, jobId: job.id, type: 'TRAVEL', startTime: left, endTime: input.start, duration: 25 * 60, createdAt: left },
                    { companyId, userId, jobId: job.id, type: 'WRENCH', startTime: input.start, endTime: done ? end : null, duration: done ? (end.getTime() - input.start.getTime()) / 1000 : null, createdAt: input.start },
                ],
            });
        }
        return { job, end };
    }

    let certificates = 0;
    async function addCertificate(jobId: string, input: PastJob, at: Date, voidReason?: string, replacesId?: string) {
        const tech = techs[input.who];
        const litres = Number(input.lines.map(([item]) => item.match(/^Geyser (\d+) L$/)?.[1]).find(Boolean) ?? 150);
        const [geyser_make, geyser_model] = GEYSERS[litres];
        const name = `${tech.firstName} ${tech.lastName}`;
        certificates += 1;
        const serial = String(certificates).padStart(4, '0');
        const sign = await signature(name);
        const answers = {
            coc_number: `DEMO-COC-${serial}`,
            installation_type: input.type === 'Geyser replacement' ? 'Replacement' : 'Repair / maintenance',
            work_description: `${input.lines.filter(([item]) => prices.get(item)?.type === 'MATERIAL').map(([item]) => item).join(', ')} fitted and tested under pressure.`,
            geyser_make, geyser_model,
            geyser_serial: `DEMO-${litres}-${serial}`,
            geyser_capacity: litres,
            energy_source: 'Electric',
            geyser_orientation: 'Horizontal',
            working_pressure: 400,
            geyser_location: 'Roof space',
            pressure_control_valve: 'pass', tp_valve: 'pass', vacuum_breakers: 'pass', drip_tray: 'pass',
            isolating_valve: 'pass', thermostat: 'pass', overflow_terminated: 'pass',
            plumber_name: name,
            pirb_registration_number: 'DEMO-NOT-REAL',
            pirb_category: 'Licensed Plumber',
            remarks: 'Made-up certificate for demonstration only. Not valid for any property.',
            declaration_confirmed: true,
            completion_date: new Date(at.getTime() + 2 * HOUR).toISOString().slice(0, 10),
            signature: sign,
        };
        return prisma.digitalFormSubmission.create({
            data: {
                companyId, jobId,
                templateId: cocForm.id,
                customerId: customers[input.customer].id,
                userId: tech.id,
                data: withMeta(answers, {
                    template: { id: cocForm.id, name: cocForm.name, description: cocForm.description, schema: cocForm.schema, updatedAt: cocForm.updatedAt.toISOString() },
                }) as object,
                signatureUrl: sign,
                createdAt: at,
                ...(voidReason ? { voidedAt: new Date(at.getTime() + DAY), voidReason, voidedById: owner.id } : {}),
                replacesId: replacesId ?? null,
            },
        });
    }

    async function pay(invoiceId: string, amount: number, method: 'EFT' | 'CASH' | 'CARD', at: Date) {
        await prisma.payment.create({ data: { companyId, invoiceId, amount, method, status: 'SUCCEEDED', paidAt: at, createdAt: at } });
    }

    async function addInvoice(jobId: string, input: PastJob, doneAt: Date) {
        const invoice = await invoiceService.createFromJob(jobId, companyId);
        const issued = new Date(doneAt.getTime() + HOUR);
        const total = Number(invoice.total);
        const terms = CUSTOMERS[input.customer].terms ?? 7;
        const naturalDue = new Date(issued.getTime() + terms * DAY);
        const dueDate = input.bill === 'overdue' && naturalDue > now ? new Date(now.getTime() - 3 * DAY) : naturalDue;
        const base = { createdAt: issued, dueDate };
        if (input.bill === 'paid') {
            const paidAt = input.paidBy ? issued : new Date(Math.min(issued.getTime() + 4 * DAY, now.getTime() - HOUR));
            await pay(invoice.id, total, input.paidBy ?? 'EFT', paidAt);
            await prisma.invoice.update({ where: { id: invoice.id }, data: { ...base, status: 'PAID', balance: 0, paidAt } });
        } else if (input.bill === 'part') {
            const half = Math.round(total * 50) / 100;
            await pay(invoice.id, half, 'EFT', new Date(issued.getTime() + 2 * DAY));
            await prisma.invoice.update({ where: { id: invoice.id }, data: { ...base, status: 'PARTIAL', balance: Math.round((total - half) * 100) / 100 } });
        } else if (input.bill !== 'draft') {
            await prisma.invoice.update({ where: { id: invoice.id }, data: { ...base, status: input.bill === 'overdue' ? 'OVERDUE' : 'SENT' } });
        } else {
            await prisma.invoice.update({ where: { id: invoice.id }, data: base });
        }
        if (input.bill === 'credited') {
            const kit = lineData([['Cistern repair kit', 1]])[0];
            const note = await creditNotesService.create(companyId, {
                customerId: customers[input.customer].id,
                invoiceId: invoice.id,
                reason: 'Only two cistern kits were needed',
                items: [{ name: kit.name, quantity: 1, unitPrice: kit.unitPrice, type: kit.type }],
            });
            await creditNotesService.issue(note.id, companyId);
            await creditNotesService.apply(note.id, companyId);
        }
    }

    for (const past of PAST) {
        const start = sast(dayFrom(now, -past.ago), past.hour);
        const { job, end } = await addJob({ ...past, start, status: 'COMPLETED', createdAt: new Date(start.getTime() - 1.5 * DAY) });
        if (past.coc) {
            const first = await addCertificate(job.id, past, end, past.coc === 'reissued' ? 'Wrong geyser size on the certificate' : undefined);
            if (past.coc === 'reissued') await addCertificate(job.id, past, new Date(end.getTime() + DAY + HOUR), undefined, first.id);
        }
        if (past.bill) await addInvoice(job.id, past, end);
    }

    const minutesFromNow = (m: number) => new Date(Math.round((now.getTime() + m * 60_000) / 900_000) * 900_000);
    await addJob({ customer: 'cele', type: 'Tap, mixer or toilet repair', title: 'Toilet keeps running', lines: [callOut, labour(1), ['Cistern repair kit', 1]], who: 'lindiwe', start: minutesFromNow(-180), workedHours: 1, status: 'COMPLETED', createdAt: new Date(now.getTime() - DAY) });
    await addJob({ customer: 'khoza', type: 'Burst or leaking pipe', title: 'Water coming through the ceiling', lines: [callOut], who: 'yusuf', start: minutesFromNow(-45), status: 'ON_SITE', createdAt: new Date(now.getTime() - 3 * HOUR) });
    await addJob({ customer: 'guesthouse', type: 'Geyser repair', title: 'Geyser tripping the power', lines: [callOut], who: 'kobus', start: minutesFromNow(90), status: 'ASSIGNED', createdAt: new Date(now.getTime() - DAY) });
    await addJob({ customer: 'govender', type: 'Blocked drain', title: 'Outside drain overflowing', lines: [callOut], start: minutesFromNow(150), status: 'REQUESTED', createdAt: new Date(now.getTime() - HOUR) });
    for (const next of AHEAD) {
        await addJob({ ...next, start: sast(dayFrom(now, next.days), next.hour), status: next.who ? 'ASSIGNED' : 'REQUESTED', createdAt: new Date(now.getTime() - 6 * HOUR) });
    }

    async function addQuote(customer: string, type: string, lines: Line[], madeDaysAgo: number, validDays: number, depositPercent?: number) {
        const quote = await estimateService.create(companyId, {
            customerId: customers[customer].id,
            templateId: jobTypes.get(type)!.id,
            items: lineData(lines).map(({ name, quantity, unitPrice, type: lineType }) => ({ name, quantity, unitPrice, type: lineType })),
            total: 0,
            ...(depositPercent ? { deposit: { type: 'PERCENT', value: depositPercent } } : {}),
        } as never);
        const createdAt = new Date(now.getTime() - madeDaysAgo * DAY);
        const update = (data: object) => prisma.estimate.update({ where: { id: quote.id }, data: { createdAt, validUntil: new Date(createdAt.getTime() + validDays * DAY), ...data } });
        return { quote, createdAt, update };
    }
    const sent = (createdAt: Date, days = 0) => new Date(createdAt.getTime() + days * DAY + HOUR);
    const accepted = async (q: Awaited<ReturnType<typeof addQuote>>, customer: string, days: number) => {
        const at = sent(q.createdAt, days);
        const { name } = customers[customer];
        await q.update({ status: 'APPROVED', sentAt: sent(q.createdAt), approvedAt: at, signedAt: at, signerName: name, signatureUrl: await signature(name), firstViewedAt: at, lastViewedAt: at, viewCount: 2 });
        return at;
    };
    const payDeposit = async (q: Awaited<ReturnType<typeof addQuote>>, at: Date) => {
        const saved = await prisma.estimate.findUniqueOrThrow({ where: { id: q.quote.id } });
        await prisma.payment.create({ data: { companyId, estimateId: saved.id, amount: Number(saved.depositAmount), method: 'EFT', status: 'SUCCEEDED', paidAt: at, createdAt: at } });
        await prisma.estimate.update({ where: { id: saved.id }, data: { depositPaidAt: at } });
    };

    const lapsed = await addQuote('guesthouse', 'Geyser replacement', [callOut, ...geyser(200)], 38, 14, 25);
    await payDeposit(lapsed, sent(lapsed.createdAt, 5));
    await lapsed.update({ status: 'EXPIRED', sentAt: sent(lapsed.createdAt), viewCount: 1 });
    const lost = await addQuote('molefe', 'Leak detection', [callOut, ['Leak detection', 1], labour(4)], 16, 14);
    await lost.update({ status: 'DECLINED', sentAt: sent(lost.createdAt), declinedAt: sent(lost.createdAt, 3), declineReason: 'Too expensive', viewCount: 1 });
    const large = await addQuote('flats', 'New geyser, solar or heat pump installation', [['Geyser 200 L', 4], ['Geyser replacement labour', 4], ['Drip tray', 4], ['Plumbing CoC', 4]], 9, 30, 50);
    await large.update({ status: 'SENT', sentAt: sent(large.createdAt) });
    const won = await addQuote('botes', 'Geyser replacement', [callOut, ...geyser(150)], 6, 30, 50);
    await payDeposit(won, new Date((await accepted(won, 'botes', 1)).getTime() + DAY));
    const booked = await addJob({ customer: 'botes', type: 'Geyser replacement', lines: [callOut, ...geyser(150)], who: 'kobus', start: sast(dayFrom(now, 4), 8), status: 'ASSIGNED', createdAt: new Date(now.getTime() - 3 * DAY) });
    await prisma.estimate.update({ where: { id: won.quote.id }, data: { jobId: booked.job.id } });
    const waiting = await addQuote('peters', 'Geyser replacement', [callOut, ...geyser(150)], 4, 30, 50);
    await waiting.update({ status: 'SENT', sentAt: sent(waiting.createdAt), firstViewedAt: sent(waiting.createdAt, 1), lastViewedAt: sent(waiting.createdAt, 2), viewCount: 3 });
    const draft = await addQuote('creche', 'Tap, mixer or toilet repair', [callOut, labour(3), ['Cistern repair kit', 2], ['Angle valve', 4]], 1, 30);
    await draft.update({});

    const [jobs, invoices, quotes, certs] = await Promise.all([
        prisma.job.count({ where: { companyId } }),
        prisma.invoice.count({ where: { companyId } }),
        prisma.estimate.count({ where: { companyId } }),
        prisma.digitalFormSubmission.count({ where: { companyId } }),
    ]);
    console.log(`\n${FIRM}: ${Object.keys(customers).length} customers, ${jobs} jobs, ${quotes} quotes, ${invoices} invoices, ${certs} certificates`);
    console.log(`Sign in with any of these and the password ${password} (shown once):`);
    for (const key of ['owner', 'office', 'kobus', 'lindiwe', 'yusuf']) console.log(`  ${key}@${DOMAIN}`);
}

main()
    .catch((err) => {
        console.error(err?.message ?? err);
        if (started) console.error(`\nStopped partway, so ${FIRM} is incomplete. Run it again on a fresh database.`);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
