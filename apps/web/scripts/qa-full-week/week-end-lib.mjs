// Shared by thu.mjs, fri.mjs and sat.mjs: signed-in screens, the office/tech API, finished jobs and phone taps.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { device, settle } from './lib.mjs';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const cents = (value) => Math.round(Number(value) * 100);
export const sum = (values) => values.reduce((total, value) => total + cents(value), 0) / 100;
export const dayIn = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(new Date(date));
/** "R 1 234,50" as shown on screen. */
export const rand = (value) => `R ${Number(value).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ').replace('.', ',')}`;
export const flat = (text) => text.replace(/[\u00a0\u202f]/g, ' ');
export const amount = (text) => Number((text ?? '').replace(/[^\d,-]/g, '').replace(',', '.'));

const shiftDate = (ms) => {
    const Real = Date;
    const now = Date.now.bind(Date);
    window.Date = new Proxy(Real, {
        construct: (t, args) => (args.length ? Reflect.construct(t, args) : new t(now() + ms)),
        apply: () => new Real(now() + ms).toString(),
        get: (t, k) => (k === 'now' ? () => now() + ms : Reflect.get(t, k)),
    });
};

/** Moves an open device's own clock, for example while it has no signal. */
export async function passTime(page, ms) {
    await page.context().addInitScript(shiftDate, ms);
    await page.evaluate(shiftDate, ms);
}

export async function openDay(lane, day) {
    const browser = await chromium.launch();
    const { state } = lane;
    const pages = [];
    const keep = (page, person) => {
        page.person = person;
        page.questions = [];
        page.on('dialog', async (box) => {
            page.questions.push(box.message());
            await box.accept();
        });
        pages.push(page);
        return page;
    };
    const go = async (page, path) => {
        await page.goto(path.startsWith('http') ? path : lane.web + path);
        await settle(page);
    };
    const signIn = async (person, options) => {
        const page = keep(await device(browser, lane, options), person);
        const who = state.people[person];
        await go(page, '/login');
        if (who.email) {
            await page.fill('#email', who.email);
            await page.fill('#password', who.password);
        } else {
            await page.getByRole('button', { name: 'Cellphone and PIN' }).or(page.getByRole('tab', { name: 'Cellphone and PIN' })).first().click();
            await page.locator('input[type=tel]').first().fill(who.phone);
            await page.locator('input[inputmode=numeric]').last().fill(who.pin);
        }
        await page.click('button[type=submit]');
        await page.waitForURL((url) => !url.pathname.startsWith('/login'));
        await settle(page);
        return page;
    };
    let address = 10;
    /** The API as this person, for checks and test steps. Ask again after moving the clock: access lasts 15 minutes. */
    const apiFor = async (person) => {
        const { email, password, phone, pin } = state.people[person];
        const reply = await lane.api()('POST', email ? '/auth/login' : '/auth/login-pin', email ? { email, password } : { phone, pin }, { 'x-qa-ip': `10.9.${lane.lane}.${address++}` });
        return lane.api(must(reply, `sign in as ${person}`).accessToken);
    };
    const book = Object.fromEntries(lane.sql(`SELECT id, name FROM "PriceBookItem" WHERE "companyId" = '${state.companyId}'`).map((i) => [i.name, i.id]));
    const shot = (page, name, fullPage = false) => page.screenshot({ path: `${lane.shots}/${day}-${name}.png`, fullPage });
    return {
        browser,
        pages,
        go,
        signIn,
        apiFor,
        shot,
        anyone: async (options) => keep(await device(browser, lane, options)),
        /** A line from the price book. */
        item: (name, quantity = 1) => ({ name, priceBookItemId: book[name], quantity }),
        follow: async (page) => passTime(page, (await lane.now()).getTime() - (await page.evaluate(() => Date.now()))),
        /** Test step: books a job through the API, dated `createdAt` so that work done earlier can be recorded on it. */
        bookJob: async (office, { customer, propertyId, person, title, lines = [], createdAt }) => {
            const { job } = must(await office('POST', '/jobs/quick', {
                customerName: 'existing',
                existingCustomerId: customer.id,
                existingPropertyId: propertyId ?? customer.propertyId,
                title,
                techId: state.people[person].id,
            }), `book ${title}`);
            for (const line of lines) must(await office('POST', `/jobs/${job.id}/line-items`, line), `line on ${title}`);
            if (createdAt) lane.sql(`UPDATE "Job" SET "createdAt" = '${createdAt.toISOString()}' WHERE id = '${job.id}'`);
            return job.id;
        },
        main: async (page) => flat(await page.locator('main').innerText()),
        toast: async (page) => flat((await page.locator('li[data-state=open]').allInnerTexts()).join(' | ')),
        idIn: (page, kind) => new RegExp(`${kind}/([0-9a-f-]{36})`).exec(page.url())?.[1],
        problems: () => pages.flatMap((p) => p.problems),
        stopped: async () => {
            for (const [i, page] of pages.entries()) if (!page.isClosed()) await shot(page, `stopped-${i}`).catch(() => undefined);
        },
    };
}

export const must = (reply, what) => {
    if (!reply.ok) throw new Error(`${what}: ${reply.status} ${JSON.stringify(reply.body).slice(0, 300)}`);
    return reply.body.data;
};

const SIGNATURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Test step: the technician's taps for a job, at the given times (within the last 24 hours). */
export async function workJob({ worker, jobId, arrive, done }) {
    const step = async (status, at) =>
        must(await worker('PATCH', `/jobs/${jobId}/status`, { status, clientAt: at.toISOString() }, { 'Idempotency-Key': randomUUID() }), `${status} on ${jobId}`);
    await step('EN_ROUTE', new Date(arrive.getTime() - 20 * MIN));
    await step('ON_SITE', arrive);
    must(await worker('POST', `/jobs/${jobId}/signatures`, { signerName: 'Customer', signatureDataUrl: SIGNATURE }), 'signature');
    await step('COMPLETED', done);
}

export async function drawSignature(page) {
    const canvas = page.locator('canvas').last();
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + 20, box.y + 40);
    await page.mouse.down();
    for (let i = 1; i < 8; i++) await page.mouse.move(box.x + 20 + i * 22, box.y + 40 + (i % 2) * 30);
    await page.mouse.up();
}

/** Two taps a tenth of a second apart, as an impatient person does. */
export async function doubleTap(page, button) {
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    const at = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.click(...at);
    await page.waitForTimeout(110);
    await page.mouse.click(...at);
}

/** The first POST to `url` reaches the server but its reply is lost, as on a bad connection. */
export async function loseFirstReply(page, url) {
    let posts = 0;
    await page.route(url, async (route) => {
        if (route.request().method() !== 'POST' || posts++ > 0) return route.continue();
        await route.fetch();
        await route.abort('connectionreset');
    });
    return () => page.unroute(url);
}

export async function download(page, button) {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
}

/** Rows of a CSV file as objects keyed by the header. */
export function csvRows(text) {
    const cells = (line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"'));
    const [head, ...lines] = text.replace(/^\ufeff/, '').trim().split(/\r?\n/).map(cells);
    return lines.map((line) => Object.fromEntries(head.filter(Boolean).map((name, i) => [name, line[i]])));
}
