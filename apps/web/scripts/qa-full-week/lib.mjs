// Shared helpers for the full-week simulation: lanes, clock, phones, message log, checks.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

export const lanePorts = (lane) => {
    const n = Number(lane);
    const database = `fieldio_qa_lane${n}`;
    return {
        lane: n,
        webPort: 3030 + n,
        apiPort: 3040 + n,
        clockPort: 3050 + n,
        web: `http://localhost:${3030 + n}`,
        api: `http://localhost:${3040 + n}`,
        clock: `http://127.0.0.1:${3050 + n}`,
        database,
        databaseUrl: `postgresql://postgres:postgres@localhost:5434/${database}?schema=public`,
    };
};

/** Everything a day script needs for its lane. State is shared between days in .qa/lane<N>/state.json. */
export function openLane(lane = process.env.QA_LANE ?? 0) {
    const p = lanePorts(lane);
    const dir = resolve(REPO, `.qa/lane${p.lane}`);
    mkdirSync(`${dir}/shots`, { recursive: true });
    const file = `${dir}/state.json`;
    const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const save = () => writeFileSync(file, JSON.stringify(state, null, 2));

    const clock = async (query = '', method = 'GET') => {
        const res = await fetch(p.clock + query, { method });
        if (!res.ok) throw new Error(await res.text());
        return res.json();
    };

    /** Rows from this lane's database. For test steps outside the app; say so when you use it. */
    const sql = (query) => {
        const out = execFileSync('docker', ['exec', '-i', 'fieldio_postgres', 'psql', '-U', 'postgres', '-d', p.database, '-tA', '-v', 'ON_ERROR_STOP=1'], {
            input: /^\s*select/i.test(query) ? `SELECT coalesce(json_agg(q), '[]') FROM (${query.replace(/;\s*$/, '')}) q` : query,
            encoding: 'utf8',
        }).trim();
        return /^\s*select/i.test(query) ? JSON.parse(out) : out;
    };

    return {
        ...p,
        state,
        save,
        sql,
        shots: `${dir}/shots`,
        now: async () => new Date((await clock()).now),
        /** Move the API clock ('2027-01-11T08:00' is South African time) and run what became due. */
        setClock: (local) => clock(`/?at=${encodeURIComponent(`${local}:00+02:00`)}`, 'POST'),
        runSchedulers: () => clock('/?tick=1', 'POST'),
        operator: (script, ...args) =>
            execFileSync(process.execPath, ['--import', 'tsx', `scripts/${script}.ts`, ...args], {
                cwd: resolve(REPO, 'apps/api'),
                env: { ...process.env, DATABASE_URL: p.databaseUrl, WEB_URL: p.web },
                encoding: 'utf8',
            }),
        /** Messages the firm "sent" (fake providers), newest first. */
        messages: (where = 'true') => sql(`SELECT channel, "toAddress", template, payload, status, error, "createdAt" FROM "NotificationLog" WHERE ${where} ORDER BY "createdAt" DESC`),
        api: (token) => apiClient(p.api, token),
        signIn: async (body) => {
            const r = await apiClient(p.api)('POST', '/auth/login', body);
            if (r.status !== 200) throw new Error(`sign-in failed: ${r.status} ${JSON.stringify(r.body)}`);
            return apiClient(p.api, r.body.data.accessToken);
        },
    };
}

function apiClient(base, token) {
    return async (method, path, body, headers = {}) => {
        const form = body instanceof FormData;
        const res = await fetch(base + path, {
            method,
            headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...headers },
            body: form ? body : body && JSON.stringify(body),
        });
        const type = res.headers.get('content-type') ?? '';
        const buf = Buffer.from(await res.arrayBuffer());
        return { status: res.status, ok: res.ok, type, size: buf.length, buf, body: type.includes('json') ? JSON.parse(buf.toString()) : buf.toString('latin1') };
    };
}

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 };
export const SMALL_PHONE = { ...PHONE, viewport: { width: 360, height: 640 } };
export const LAPTOP = { viewport: { width: 1366, height: 768 } };
export const MONEY = /\bR\s?\d[\d\s]*(?:[.,]\d\d)?\b/;

let nextIp = 10;
/** A person's device: its clock follows the lane's clock, and it has its own internet address. */
export async function device(browser, lane, options) {
    const { offset } = await (await fetch(lane.clock)).json();
    const context = await browser.newContext({
        locale: 'en-ZA',
        timezoneId: 'Africa/Johannesburg',
        permissions: ['clipboard-read', 'clipboard-write'],
        extraHTTPHeaders: { 'x-qa-ip': `10.0.${lane.lane}.${nextIp++}` },
        ...options,
    });
    await context.addInitScript((ms) => {
        const Real = Date;
        const now = Date.now.bind(Date);
        window.Date = new Proxy(Real, {
            construct: (t, args) => (args.length ? Reflect.construct(t, args) : new t(now() + ms)),
            apply: () => new Real(now() + ms).toString(),
            get: (t, k) => (k === 'now' ? () => now() + ms : Reflect.get(t, k)),
        });
    }, offset);
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.problems = [];
    page.on('pageerror', (e) => page.problems.push(`crash: ${e.message}`));
    page.on('response', (r) => r.status() >= 500 && page.problems.push(`${r.status()} ${r.request().method()} ${r.url()}`));
    return page;
}

export const settle = (page) => page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => undefined);
export const textOf = (page) => page.locator('body').innerText();

/** Collects results; `finish` prints failures and sets the exit code. */
export function checker(day) {
    const results = [];
    const check = (step, ok, note) => {
        results.push({ step, ok: Boolean(ok) });
        console.log(`${ok ? 'PASS' : 'FAIL'} ${day} ${step}${ok || note === undefined ? '' : `\n       ${(typeof note === 'string' ? note : JSON.stringify(note))?.slice(0, 500)}`}`);
        return Boolean(ok);
    };
    const finish = () => {
        const failed = results.filter((r) => !r.ok).length;
        console.log(`\n${day}: ${results.length - failed}/${results.length} passed`);
        process.exitCode = failed ? 1 : 0;
    };
    return { check, finish };
}
