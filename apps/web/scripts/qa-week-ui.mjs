// Browser half of the weekly QA. Run apps/api/scripts/qa-week.ts first (it writes the logins).
//   node scripts/qa-week-ui.mjs [state-file] [screenshot-dir]
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const WEB = process.env.QA_WEB_URL ?? 'http://localhost:3020';
const state = JSON.parse(readFileSync(resolve(process.argv[2] ?? '../../.qa/week.json'), 'utf8'));
const shots = resolve(process.argv[3] ?? '../../.qa/shots');
mkdirSync(shots, { recursive: true });

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 };
const problems = [];
let checks = 0;
const check = (name, ok, note = '') => {
    checks++;
    if (!ok) problems.push(`${name}${note ? `: ${note}` : ''}`);
};

const browser = await chromium.launch();

async function signIn(who, device) {
    const context = await browser.newContext(device);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(`${WEB}/login`);
    await page.fill('#email', state.emails[who]);
    await page.fill('#password', state.password);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    return { context, page };
}

/** Opens a page and reports crashes, server errors, bad numbers and sideways scrolling. */
async function visit(page, label, path, { phone = false } = {}) {
    const seen = [];
    const onResponse = (r) => {
        if (r.status() >= 400 && r.status() !== 401 && !r.url().includes('_rsc')) seen.push(`${r.status()} ${new URL(r.url()).pathname}`);
    };
    const onError = (e) => seen.push(`crash ${e.message}`);
    page.on('response', onResponse);
    page.on('pageerror', onError);
    await page.goto(WEB + path);
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
    const text = await page.locator('body').innerText();
    page.off('response', onResponse);
    page.off('pageerror', onError);
    if (/RNaN|\bNaN\b|Invalid Date|\[object Object\]/.test(text)) seen.push('bad value on screen');
    if (/Application error|Something went wrong/i.test(text)) seen.push('error screen');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (phone && wide > 2) seen.push(`scrolls sideways by ${wide}px`);
    check(`${label} ${path}`, seen.length === 0, [...new Set(seen)].join('; '));
    return text;
}

async function office(who, paths, device, label) {
    const { context, page } = await signIn(who, device);
    for (const path of paths) await visit(page, label, path, { phone: device === PHONE });
    await page.goto(`${WEB}/home`);
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
    await page.screenshot({ path: `${shots}/${label.replace(/\W+/g, '-')}.png` });
    await context.close();
}

async function bongani() {
    const { context, page } = await signIn('bongani', PHONE);
    for (const path of ['/home', '/my-schedule', '/time-tracking', '/my-van/stock', '/settings/account']) await visit(page, 'Tech phone', path, { phone: true });
    await visit(page, 'Tech phone', `/home?job=${state.jobs.geyser}`, { phone: true });
    check('Tech screens show no money', !/\bR\s?\d[\d\s]*[.,]\d\d\b/.test(await page.locator('body').innerText()));
    await page.screenshot({ path: `${shots}/tech-job.png` });
    await context.close();
}

async function leratoOffline() {
    const { context, page } = await signIn('lerato', PHONE);
    await page.goto(`${WEB}/home?job=${state.jobs.emergency}`);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    await context.setOffline(true);
    const route = page.getByRole('button', { name: /start route|on my way/i }).first();
    await route.click();
    await page.waitForTimeout(500);
    const text = await page.locator('body').innerText();
    check('Offline: the phone says so', /offline|no signal/i.test(text), text.slice(0, 200));
    await page.waitForTimeout(1500);
    await page.reload().catch(() => undefined);
    await page.waitForTimeout(2500);
    check('Offline: the app reopens with the job', /Kitchen drain blocked/.test(await page.locator('body').innerText()));
    await page.screenshot({ path: `${shots}/tech-offline.png` });
    const synced = page.waitForResponse((r) => r.url().includes(`/jobs/${state.jobs.emergency}/status`) && r.request().method() === 'PATCH', { timeout: 20_000 });
    await context.setOffline(false);
    const res = await synced.catch(() => null);
    check('Offline: the tap syncs on reconnect', res?.ok(), res ? String(res.status()) : 'no sync');
    await context.close();
}

async function customer() {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    const portal = await visit(page, 'Customer portal', `/portal/${state.naidooPortal}`, { phone: true });
    check('Portal shows the firm', /Mthembu Plumbing/.test(portal));
    await page.screenshot({ path: `${shots}/customer-portal.png` });
    await visit(page, 'Customer pay page', `/pay/${state.payToken}`, { phone: true });
    const book = await visit(page, 'Booking page', `/book/${state.companyId}`, { phone: true });
    check('Booking page does not offer Christmas Day', !/25 Dec/.test(book));
    await context.close();
}

const OFFICE_PAGES = ['/home', '/schedule', '/jobs', '/customers', '/estimates', '/invoices', '/credit-notes', '/statements', '/inbox', '/forms', '/job-templates', '/time-tracking', `/jobs/${state.jobs.geyser}`, `/invoices/${state.invoices.part}`];
const run = (name, fn) => fn().catch((e) => check(name, false, e.message.split('\n')[0]));
await Promise.all([
    run('Owner', () => office('sipho', [...OFFICE_PAGES, '/reports', '/kpi', '/vans', '/bookings', '/settings/company', '/settings/users', '/settings/price-book', '/settings/account'], DESKTOP, 'Owner laptop')),
    run('Owner phone', () => office('sipho', ['/home', '/schedule', '/jobs', '/customers', '/invoices', '/settings/users', '/settings/company', `/jobs/${state.jobs.geyser}`], PHONE, 'Owner phone')),
    run('Office', () => office('nomsa', OFFICE_PAGES, DESKTOP, 'Office laptop')),
    run('Dispatcher', () => office('thandi', ['/home', '/schedule', '/jobs', '/customers', '/bookings', '/inbox', '/vans', '/time-tracking', `/jobs/${state.jobs.burst}`], DESKTOP, 'Dispatcher laptop')),
    run('Bongani', bongani),
    run('Lerato offline', leratoOffline),
    run('Customer', customer),
]);
await browser.close();
for (const p of problems) console.log(`FAIL ${p}`);
console.log(`\n${checks - problems.length}/${checks} browser checks passed. Screenshots: ${shots}`);
process.exitCode = problems.length ? 1 : 0;
