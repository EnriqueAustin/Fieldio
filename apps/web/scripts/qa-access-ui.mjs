// Browser check of sign-in, view switching, plans and starter packs, on a new QA firm.
//   DATABASE_URL=postgresql://postgres:postgres@localhost:5434/fieldio_qa?schema=public \
//     node scripts/qa-access-ui.mjs [screenshot-dir]
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const WEB = process.env.QA_WEB_URL ?? 'http://localhost:3020';
const API = process.env.QA_API_URL ?? 'http://localhost:3021';
if (![WEB, API].every((u) => u.startsWith('http://localhost:'))) throw new Error('QA runs against a local stack only');
if (!/\/[^/?]*qa[^/?]*(\?|$)/.test(process.env.DATABASE_URL ?? '')) throw new Error('DATABASE_URL must point at a QA database');

const shots = resolve(process.argv[2] ?? '../../.qa/shots');
mkdirSync(shots, { recursive: true });
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 };
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const MONEY = /\bR\s?\d[\d\s]*[.,]\d\d\b/;

let failed = 0;
const check = (name, ok, note = '') => {
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !note ? '' : `: ${String(note).slice(0, 300)}`}`);
};
const operator = (script, ...args) =>
    execFileSync(process.execPath, ['--import', 'tsx', `scripts/${script}.ts`, ...args], { cwd: resolve('../api'), encoding: 'utf8' });

const run = Date.now().toString(36);
const email = `owner.${run}@qa.example.test`;
const created = operator('create-company', '--company', `Ndlovu Plumbing QA ${run}`, '--email', email, '--first', 'Thabo', '--last', 'Ndlovu', '--plan', 'team');
const password = /Password: (\S+)/.exec(created)[1];
const companyId = /\(([0-9a-f-]{36})\)/.exec(created)[1];
check('create-company starts a Team trial', /Team, up to 5 people, 30-day trial/.test(created), created.replace(password, '***'));
const setPlan = (...args) => operator('set-plan', '--company', companyId, ...args);

const signedIn = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
const api = async (method, path, body) => {
    const res = await fetch(API + path, {
        method,
        headers: { Authorization: `Bearer ${signedIn.data.accessToken}`, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.message}`);
    return json.data;
};

const browser = await chromium.launch();
const open = async (device) => {
    const context = await browser.newContext({ ...device, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on('pageerror', (e) => check('No crash on screen', false, e.message));
    return page;
};
const settle = (page) => page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
const text = (page) => page.locator('body').innerText();
const shot = async (page, name) => {
    await page.screenshot({ path: `${shots}/access-${name}.png` });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${name} fits the screen`, wide <= 2, `${wide}px too wide`);
};
const officeSignIn = async (page) => {
    await page.goto(`${WEB}/login`);
    await page.fill('#email', email);
    await page.fill('#password', password);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    await settle(page);
};

try {
    const office = await open(DESKTOP);
    await officeSignIn(office);
    await office.getByRole('button', { name: 'Add plumbing pack' }).waitFor();
    await shot(office, 'setup-desktop');
    await office.getByRole('button', { name: 'Add plumbing pack' }).click();
    await office.getByText('Plumbing pack added', { exact: true }).first().waitFor();
    await office.goto(`${WEB}/job-templates`);
    await office.getByText('Geyser replacement', { exact: true }).waitFor();
    await shot(office, 'job-types-desktop');
    const forms = (await api('GET', '/digital-forms/templates')).templates;
    check('Pack adds a required CoC', forms.some((f) => f.schema.requiresCoc && f.schema.requiredForCompletion));

    await office.goto(`${WEB}/settings/users`);
    await office.getByRole('button', { name: 'Add Member' }).click();
    await office.fill('#firstName', 'Bongani');
    const cell = `07${String(Date.now()).slice(-8)}`;
    await office.fill('#phone', cell);
    await shot(office, 'add-technician-desktop');
    await office.getByRole('button', { name: 'Add and get PIN link' }).click();
    const link = await office.getByLabel('PIN link', { exact: true }).inputValue();
    const wa = await office.getByRole('link', { name: /Send on WhatsApp/ }).getAttribute('href');
    check('WhatsApp button carries the link', wa.startsWith('https://wa.me/27') && decodeURIComponent(wa).includes(link), wa);
    await shot(office, 'pin-link-desktop');
    await office.keyboard.press('Escape');
    check('Team page counts people', /2 of 5 people on your Team plan/.test(await text(office)));

    await office.getByRole('row', { name: /Thabo/ }).getByRole('button', { name: 'Edit' }).click();
    await office.getByLabel(/Also does jobs/).check();
    await office.getByRole('button', { name: 'Save', exact: true }).click();
    await office.getByRole('button', { name: 'Switch to field view' }).waitFor();
    check('Owner gets the view switch without signing in again', true);
    await shot(office, 'team-desktop');

    const field = await open(PHONE);
    await field.goto(link);
    await field.fill('#pin', '482915');
    await field.fill('#confirm', '482915');
    await shot(field, 'set-pin-phone');
    await field.click('button[type=submit]');
    await field.waitForURL((u) => u.pathname === '/home');

    const { users } = await api('GET', '/users');
    const tech = users.find((u) => u.firstName === 'Bongani');
    const owner = users.find((u) => u.email === email);
    const added = await api('POST', '/customers', {
        name: 'Mrs Naidoo',
        phone: '082 555 0199',
        property: { addressLine1: '4 Marine Dr', city: 'Durban', state: 'KZN', zip: '4001', country: 'ZA' },
    });
    const { customer } = await api('GET', `/customers/${added.customer.id}`);
    const property = customer.properties[0];
    const start = new Date(Date.now() + 10 * 60_000).toISOString();
    const end = new Date(Date.now() + 70 * 60_000).toISOString();
    const book = async (title, techId) =>
        (await api('POST', '/jobs', { title, customerId: customer.id, propertyId: property.id, techId, scheduledStart: start, scheduledEnd: end, allowOverlap: true })).job;
    const techJob = await book('Leaking tap', tech.id);
    const ownerJob = await book('Burst pipe', owner.id);
    await api('POST', '/digital-forms/templates', { name: 'Geyser photo record', schema: { fields: [{ key: 'photo', label: 'Photo of the geyser', type: 'photo', required: true }] } });
    await api('POST', `/jobs/${ownerJob.id}/line-items`, { name: 'Copper pipe', type: 'MATERIAL', quantity: 2, unitPrice: 987.65 });

    await field.goto(`${WEB}/home`);
    await field.getByText('Leaking tap').first().waitFor();
    await field.goto(`${WEB}/settings/account`);
    await field.getByText('Change PIN').first().waitFor();
    check('A phone-only technician sees no password form', !/Change password/.test(await text(field)));
    await shot(field, 'account-phone');

    const again = await open(PHONE);
    await again.goto(`${WEB}/login`);
    await again.fill('#email', email);
    await again.fill('#password', 'WrongPass1');
    await again.click('button[type=submit]');
    await again.getByText(/invalid|incorrect/i).first().waitFor();
    check('A wrong password says so', true);
    await again.getByRole('button', { name: 'Cellphone and PIN' }).click();
    await again.fill('#phone', cell);
    await again.fill('#pin', '000001');
    await again.click('button[type=submit]');
    await again.getByText(/do not match/).waitFor();
    await shot(again, 'login-phone');
    await again.fill('#pin', '482915');
    await again.click('button[type=submit]');
    await again.getByText('Leaking tap').first().waitFor();
    check('Technician signs in with cellphone and PIN', true);
    await again.context().close();

    const both = await open(PHONE);
    await officeSignIn(both);
    await both.goto(`${WEB}/jobs/${ownerJob.id}`);
    await both.getByRole('tab', { name: /Line Items/ }).click();
    await both.getByText('Copper pipe').first().waitFor();
    check('Office view shows the price', /987[.,]65/.test(await text(both)));
    await both.getByRole('button', { name: 'Account menu' }).click();
    await shot(both, 'switch-phone');
    await both.getByRole('button', { name: 'Switch to field view' }).click();
    await both.getByText('Burst pipe').first().waitFor();
    await both.waitForTimeout(2500);
    const fieldText = await text(both);
    check('Field view shows no money', !MONEY.test(fieldText), fieldText);
    check("Field view shows only the owner's jobs", !/Leaking tap/.test(fieldText));
    const saved = await both.evaluate(
        () =>
            new Promise((done) => {
                const req = indexedDB.open('fieldio-offline');
                req.onsuccess = () => {
                    const all = req.result.transaction('rq-cache').objectStore('rq-cache').getAll();
                    all.onsuccess = () => done(JSON.stringify(all.result));
                };
            }),
    );
    check('Field cache is saved on the phone', saved.includes('Burst pipe'));
    check('No prices are saved on the phone', !saved.includes('987.65'));
    await shot(both, 'field-view-phone');
    await both.reload();
    await both.getByText('Burst pipe').first().waitFor();
    await both.getByRole('button', { name: 'Account menu' }).click();
    check('Field view survives a reload', await both.getByRole('button', { name: 'Switch to office view' }).isVisible());
    await both.getByRole('button', { name: 'Switch to office view' }).click();
    await both.getByRole('link', { name: /Customers/ }).first().waitFor();
    check('Owner gets back to the office', true);

    await field.goto(`${WEB}/home?job=${techJob.id}`);
    const route = field.getByRole('button', { name: /start route|on my way/i }).first();
    await route.waitFor();
    await field.screenshot({ path: `${shots}/access-read-only-form-photo.png` });
    check('set-plan makes the account read-only', /read-only/.test(setPlan('--unpaid')));
    await route.click();
    await field.getByText(/saved on this phone, waiting/).waitFor();
    await field.getByText(/company's account is read-only/).waitFor();
    const arrive = field.getByRole('button', { name: /arrive|on site/i }).first();
    await arrive.waitFor();
    await field.waitForTimeout(1100);
    await arrive.click();
    await field.getByText(/2 changes saved on this phone, waiting/).waitFor();
    check('The next step can be recorded while read-only', true);
    const form = field.getByRole('button', { name: /Geyser photo record/ });
    await form.click();
    await field.locator('input[type=file]').first().setInputFiles(`${shots}/access-read-only-form-photo.png`);
    await field.getByRole('img').last().waitFor();
    await field.getByRole('button', { name: /^submit/i }).click();
    await field.getByText(/3 changes saved on this phone, waiting/).waitFor();
    check('A form with a photo closes and is kept, not reported as failed', (await form.isDisabled()) && !/not submitted/i.test(await text(field)));
    await shot(field, 'read-only-phone');
    await field.waitForTimeout(1500);
    await field.reload();
    await field.getByText(/3 changes saved on this phone, waiting/).waitFor();
    check('Held work survives a reload', true);
    const statusOf = async () => (await api('GET', `/jobs/${techJob.id}`)).job.status;
    const before = await statusOf();
    check('Nothing was changed while read-only', before === 'ASSIGNED', before);

    await office.goto(`${WEB}/home`);
    await office.getByText(/this account is read-only/).waitFor();
    await shot(office, 'read-only-desktop');
    await office.goto(`${WEB}/settings/company`);
    await office.getByText('Unpaid, read-only').waitFor();
    await shot(office, 'plan-card-desktop');
    const booking = await open(PHONE);
    await booking.goto(`${WEB}/book/${companyId}`);
    await settle(booking);
    check('Booking page is closed', /not taking online bookings/i.test(await text(booking)), await text(booking));
    await shot(booking, 'booking-closed-phone');

    setPlan('--paid');
    await field.reload();
    await field.waitForFunction(() => !/waiting for the account/.test(document.body.innerText));
    for (let i = 0; i < 20 && (await statusOf()) !== 'ON_SITE'; i++) await field.waitForTimeout(500);
    check('Held work sends itself in order once paid', (await statusOf()) === 'ON_SITE', await statusOf());
    const records = async () => (await api('GET', `/digital-forms/jobs/${techJob.id}/forms`)).submissions;
    for (let i = 0; i < 20 && !(await records()).length; i++) await field.waitForTimeout(500);
    const sentForms = await records();
    check('The form arrives once, with its photo', sentForms.length === 1 && /photoId|dataUrl/.test(JSON.stringify(sentForms[0].answers ?? sentForms[0])), JSON.stringify(sentForms));
    await office.goto(`${WEB}/home`);
    await settle(office);
    check('Banner is gone once paid', !/read-only/.test(await text(office)));

    setPlan('--paid', '--users', '3');
    const extras = await Promise.allSettled(
        [1, 2, 3].map((n) => api('POST', '/users', { firstName: `Extra ${n}`, email: `extra${n}.${email}`, password, role: 'TECHNICIAN' })),
    );
    check('Adding people at the same moment cannot beat the limit', extras.filter((r) => r.status === 'fulfilled').length === 1, JSON.stringify(extras.map((r) => r.reason?.message ?? 'added')));
} catch (e) {
    check('Run finished', false, e.message);
    for (const [i, c] of browser.contexts().entries()) await c.pages()[0]?.screenshot({ path: `${shots}/access-error-${i}.png` });
}
await browser.close();
console.log(failed ? `\n${failed} failed` : '\nAll access checks passed');
process.exitCode = failed ? 1 : 0;
