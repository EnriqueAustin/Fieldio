// Checks the public website and that the installed app never opens on it, even with no signal.
// Needs qa-api, qa-web and a run of apps/api/scripts/qa-week.ts (it writes the logins).
//   node scripts/qa-website.mjs [state-file] [screenshot-dir]
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const WEB = process.env.QA_WEB_URL ?? 'http://localhost:3020';
const state = JSON.parse(readFileSync(resolve(process.argv[2] ?? '../../.qa/week.json'), 'utf8'));
const shots = resolve(process.argv[3] ?? '../../.qa/shots-website');
mkdirSync(shots, { recursive: true });

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const SITE_PAGES = [...(await (await fetch(`${WEB}/sitemap.xml`)).text()).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
const FULL_SHOTS = ['/', '/free-quote-maker', '/hourly-rate-calculator'];

let failed = 0;
const check = (name, ok, note = '') => {
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${note ? ` (${note})` : ''}`);
};
const path = (page) => page.url().replace(WEB, '');

async function website(browser) {
    const devices = [['desktop', DESKTOP], ['phone', PHONE], ['small phone', { ...PHONE, viewport: { width: 320, height: 640 } }]];
    await Promise.all([...devices.map(([label, device]) => sitePages(browser, label, device)), linksAndTitles(), menus(browser)]);
    await journeys(browser);
}

/** Every page is reachable, every link on it goes somewhere, and no two share a title or description. */
async function linksAndTitles() {
    const html = await Promise.all(SITE_PAGES.map(async (url) => [url, await (await fetch(WEB + url)).text()]));
    const links = new Set(html.flatMap(([, text]) => [...text.matchAll(/(?:href|src)="(\/[^"#?]*)/g)].map((m) => m[1])));
    const broken = [];
    await Promise.all([...links].map(async (l) => (await fetch(WEB + l)).ok || broken.push(l)));
    check(`${links.size} links on ${SITE_PAGES.length} pages`, broken.length === 0, broken.join(', '));
    const linked = SITE_PAGES.filter((url) => !links.has(url));
    check('every page is linked from another', linked.length === 0, linked.join(', '));
    for (const [what, pattern] of [['title', /<title>(.*?)<\/title>/], ['description', /<meta name="description" content="(.*?)"/], ['main heading', /<h1[^>]*>(.*?)<\/h1>/s]]) {
        const values = html.map(([, text]) => text.match(pattern)?.[1]);
        check(`every page has its own ${what}`, values.every(Boolean) && new Set(values).size === values.length);
    }
    check('an unknown guide is a 404', (await fetch(`${WEB}/guides/nope`)).status === 404);
}

async function menus(browser) {
    const phone = await browser.newPage(PHONE);
    await phone.goto(`${WEB}/`);
    await phone.locator('header summary').click();
    await phone.locator('header details').getByRole('link', { name: 'Electricians' }).click();
    await phone.waitForURL(`${WEB}/trades/electricians`);
    check('the phone menu opens a page', !(await phone.locator('header details').getAttribute('open')));
    await phone.close();

    const page = await browser.newPage(DESKTOP);
    await page.goto(`${WEB}/pricing`, { waitUntil: 'networkidle' });
    const quotes = page.locator('header').getByRole('link', { name: 'Quotes and invoices' });
    const hidden = !(await quotes.isVisible());
    await page.locator('header').getByRole('link', { name: 'Features', exact: true }).focus();
    await quotes.waitFor();
    check('the Features menu opens from the keyboard', hidden);
    const costs = async (n) => {
        await page.locator('#users').fill(String(n));
        return page.locator('#users ~ ul').innerText();
    };
    const [one, five, fifteen] = [await costs(1), await costs(5), await costs(15)];
    check('the cost slider adds up', /R349/.test(one) && /R999/.test(five) && /R1,745/.test(five) && /R2,499/.test(fifteen) && /R5,235/.test(fifteen));
    await costs(2);
    check('the cost slider says when Fieldio costs more', /ServCraft and Tradify costs? less/.test(await page.locator('#cost-title').locator('xpath=ancestor::section').innerText()));
    await page.close();
}

async function sitePages(browser, label, device) {
    const context = await browser.newContext(device);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    for (const url of SITE_PAGES) {
        const seen = [];
        const onRequest = (r) => seen.push(r.url());
        page.on('request', onRequest);
        await page.goto(WEB + url, { waitUntil: 'networkidle' });
        page.off('request', onRequest);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        const login = page.locator('header a', { hasText: 'Log in' });
        const box = await login.boundingBox();
        const rightmost = box && device.viewport.width - (box.x + box.width) <= 80 && box.y < 60;
        const viewport = await page.locator('meta[name=viewport]').getAttribute('content');
        const problems = [
            wide > 0 && `scrolls sideways by ${wide}px`,
            !rightmost && 'Log in is not at the top right',
            /maximum-scale|user-scalable/.test(viewport) && 'zoom is blocked',
            seen.some((u) => u.includes(':3021') || u.endsWith('/sw.js') || u.includes('manifest.json')) && 'loads part of the app',
            (await page.locator('a[href^="/register"]').count()) > 0 && 'has a Register link',
            !(await page.locator('meta[name=description]').getAttribute('content')) && 'no description',
            !(await page.locator('meta[property="og:image"]').getAttribute('content'))?.startsWith('http') && 'no share image',
            ...errors.splice(0),
        ].filter(Boolean);
        check(`${label} ${url}`, problems.length === 0, problems.join('; '));
    }
    if (label !== 'small phone') {
        for (const url of FULL_SHOTS) {
            await page.goto(WEB + url, { waitUntil: 'networkidle' });
            const name = `${label}-${url.slice(1) || 'home'}`;
            await page.screenshot({ path: join(shots, `${name}-top.png`) });
            await page.evaluate(async () => {
                document.querySelectorAll('img').forEach((i) => (i.loading = 'eager'));
                for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
                window.scrollTo(0, 0);
            });
            await page.waitForLoadState('networkidle');
            await page.screenshot({ path: join(shots, `${name}-full.png`), fullPage: true });
        }
    }
    await context.close();
}

async function journeys(browser) {
    const page = await browser.newPage(DESKTOP);
    await page.goto(`${WEB}/`);
    await page.locator('header a', { hasText: 'Log in' }).click();
    await page.waitForURL(`${WEB}/login`);
    check('Log in opens the sign-in page', await page.locator('#email').isVisible());
    await page.fill('#email', state.emails.sipho);
    await page.fill('#password', state.password);
    await page.click('button[type=submit]');
    await page.waitForURL(`${WEB}/home`);
    check('an owner signs in to /home', true);
    await page.goto(`${WEB}/`);
    const open = page.locator('header a', { hasText: 'Open Fieldio' });
    check('signed in, the website offers Open Fieldio in place of Log in', (await open.isVisible()) && !(await page.locator('header a', { hasText: 'Log in' }).isVisible()));
    await open.click();
    await page.waitForURL(`${WEB}/home`);
    await page.goto(`${WEB}/?job=abc`);
    check('an old job link still reaches the app', path(page).startsWith('/home'), path(page));
    await page.close();

    const quote = await browser.newPage(DESKTOP);
    await quote.goto(`${WEB}/free-quote-maker`, { waitUntil: 'networkidle' });
    await quote.getByLabel('Business name').fill('Test Plumbing');
    await quote.getByLabel("Customer's name").fill('Test Customer');
    await quote.getByLabel('Item 1', { exact: true }).last().fill('Fit geyser');
    await quote.getByLabel('Price each').fill('1500');
    const [pdf] = await Promise.all([quote.waitForEvent('download'), quote.getByRole('button', { name: 'Download PDF' }).click()]);
    const bytes = readFileSync(await pdf.path());
    check('the quote maker makes a PDF', bytes.subarray(0, 5).toString() === '%PDF-', pdf.suggestedFilename());
    await quote.close();
}

/** A phone with Fieldio on its home screen. Closing and reopening it is a cold start. */
async function openInstalledApp(profile, { offline }) {
    // setOffline alone does not reach the service worker's own requests; a dead proxy cuts everything.
    const args = offline ? ['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=<-loopback>'] : [];
    const context = await chromium.launchPersistentContext(profile, { ...PHONE, args });
    await context.setOffline(offline);
    const page = context.pages()[0] ?? (await context.newPage());
    // What an iPhone reports for an app opened from its icon.
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    return { context, page };
}

const jobsText = async (page) => {
    await page.waitForFunction(() => !/Loading access/.test(document.body.innerText) && document.body.innerText.length > 80, null, { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    return page.locator('body').innerText();
};
const isWebsite = (text) => /South African trades/.test(text);

async function installedApp() {
    const manifest = await (await fetch(`${WEB}/manifest.json`)).json();
    check('the app icon opens /home', manifest.start_url === '/home' && manifest.id === '/');

    const profile = mkdtempSync(join(tmpdir(), 'fieldio-pwa-'));
    let context, page;
    try {
        ({ context, page } = await openInstalledApp(profile, { offline: false }));
        await page.goto(`${WEB}/`);
        await page.waitForURL(`${WEB}/login`);
        check('installed, signed out: "/" goes to sign-in, not the website', true);
        await page.fill('#email', state.emails[process.env.QA_TECH ?? 'bongani']);
        await page.fill('#password', state.password);
        await page.click('button[type=submit]');
        await page.waitForURL(`${WEB}/home`);
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
        await page.waitForTimeout(3000);
        const online = await jobsText(page);
        check('a technician signs in to the field home', /Jobs/.test(online) && !isWebsite(online));
        const stored = await page.evaluate(async () => {
            const urls = [];
            for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(`${name} ${new URL(r.url).pathname}`);
            return urls;
        });
        check('the app is stored for offline use and the website is not', stored.includes('fieldio-v6 /home') && !stored.some((u) => u.endsWith(' /')), `${stored.length} files`);
        await context.close();

        for (const start of ['/home', '/', '/?job=old-link', '/my-schedule', '/my-van/stock']) {
            ({ context, page } = await openInstalledApp(profile, { offline: true }));
            const crashes = [];
            page.on('pageerror', (e) => crashes.push(e.message));
            await page.goto(WEB + start).catch((e) => crashes.push(e.message.split('\n')[0]));
            const text = await jobsText(page);
            const signal = await page.evaluate(() => fetch(`/robots.txt?${Math.random()}`).then((r) => r.ok, () => false));
            const wanted = start.startsWith('/my-') ? start : '/home';
            check(
                `cold start, no signal, ${start}`,
                !signal && path(page).startsWith(wanted) && !isWebsite(text) && /your work is saved on this device/.test(text) && !/Loading access|Application error|couldn't reach the network/.test(text) && text.length > 80 && crashes.length === 0,
                `${path(page)}${signal ? ', still had signal' : ''}${crashes.length ? `, ${crashes[0]}` : ''}`,
            );
            await page.screenshot({ path: join(shots, `installed-offline-${start.replace(/\W+/g, '-').replace(/^-|-$/g, '') || 'root'}.png`) });
            await context.close();
        }

        ({ context, page } = await openInstalledApp(profile, { offline: false }));
        await page.goto(`${WEB}/`);
        await page.waitForURL(`${WEB}/home`);
        check('an older app icon that opens "/" lands on /home', !isWebsite(await jobsText(page)));
        await context.close();
    } catch (e) {
        check('installed app', false, `${e.message.split('\n')[0]} at ${path(page)}`);
    } finally {
        await context?.close().catch(() => undefined);
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
}

const browser = await chromium.launch();
const only = process.env.QA_ONLY;
await Promise.all([only !== 'app' && website(browser), only !== 'site' && installedApp()]);
await browser.close();
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
