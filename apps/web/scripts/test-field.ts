import assert from 'node:assert/strict';
import { QueryClient, dehydrate, hydrate, onlineManager } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import api from '../src/lib/api';
import { createFormDrafts, type FormDraft } from '../src/lib/form-drafts';
import {
    OFFLINE_KEYS,
    changeUnsentQuantity,
    clockAfterTap,
    jobLabel,
    registerOfflineMutationDefaults,
    retryAllFieldWork,
    savedLineItemId,
} from '../src/lib/offline-mutations';
import { firstProblem, limitProblem, startingValues, todayIn } from '../src/components/dashboard/technician/form-rules';
import { canOpenPath } from '../src/lib/route-access';
import { EMPTY_DRAFT, buildQuote } from '../src/lib/site/quote';
import { sitePaymentText } from '../src/components/jobs/site-payment-text';
import {
    clockStopped,
    customerHint,
    getJobTiming,
    getPrimaryAction,
    getSecondaryAction,
    pickNextJob,
    type TechnicianJob,
} from '../src/components/dashboard/technician/types';

type Call = { method: string; url: string; body: any; key?: string };
let calls: Call[] = [];
/** Decides what the server answers; throw for a refusal. */
let server: (call: Call) => any = () => ({});
api.interceptors.request.clear();
api.interceptors.response.clear();
api.defaults.adapter = async (config: any) => {
    const call = { method: config.method, url: config.url, body: config.data && JSON.parse(config.data), key: config.headers['Idempotency-Key'] };
    calls.push(call);
    return { data: await server(call), status: 200, statusText: 'OK', headers: {}, config };
};
const refuse = (status: number, message: string) => {
    throw new AxiosError('Request failed', 'ERR', undefined, undefined, { status, data: { message } } as any);
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const JOBS = ['technician-assigned-jobs', 'u1'];

let signedIn = 'u1';
function memoryDrafts() {
    const saved = new Map<string, FormDraft>();
    const drafts = createFormDrafts(
        {
            get: async (k) => saved.get(k),
            set: async (k, v) => void saved.set(k, structuredClone(v)),
            del: async (k) => void saved.delete(k),
            keys: async (prefix) => [...saved.keys()].filter((k) => k.startsWith(prefix)),
        },
        () => signedIn
    );
    return { saved, drafts };
}

function phone(drafts = memoryDrafts().drafts) {
    const qc = new QueryClient();
    registerOfflineMutationDefaults(qc, drafts);
    for (const key of Object.values(OFFLINE_KEYS)) {
        qc.setMutationDefaults(key, { ...qc.getMutationDefaults(key), retryDelay: 20 });
    }
    qc.setQueryData(JOBS, [{ id: 'j1', number: 12, title: 'Burst geyser', status: 'ON_SITE', lineItems: [] }]);
    const act = (key: readonly string[], variables: any) => {
        const m = qc.getMutationCache().build(qc, qc.defaultMutationOptions({ mutationKey: key as any }));
        void m.execute(variables).catch(() => undefined);
        return m;
    };
    const lines = () => (qc.getQueryData(JOBS) as any[])[0].lineItems;
    return { qc, act, lines };
}

const run = async (name: string, fn: () => void | Promise<void>) => {
    calls = [];
    server = () => ({});
    signedIn = 'u1';
    onlineManager.setOnline(true);
    await fn();
    console.log(`PASS ${name}`);
};

const NOW = new Date(2027, 0, 12, 9, 0);
const at = (day: number, hour = 8) => new Date(2027, 0, day, hour).toISOString();
const job = (id: string, over: Partial<TechnicianJob> = {}) =>
    ({ id, status: 'ASSIGNED', priority: 'MEDIUM', title: id, scheduledStart: at(12), ...over }) as TechnicianJob;
const next = (...jobs: TechnicianJob[]) => pickNextJob(jobs, NOW)?.id ?? null;

const COC = [
    { key: 'rating', type: 'number' as const, label: 'Main switch rating', min: 0, required: true },
    { key: 'date', type: 'date' as const, label: 'Date of test', noFuture: true },
    { key: 'supply', type: 'select' as const, label: 'Supply', options: ['Single', 'Three'] },
    { key: 'tests', type: 'table' as const, label: 'Tests', columns: [{ key: 'ohm', label: 'Earth', type: 'number' as const, min: 0 }] },
    { key: 'photos', type: 'photo' as const, label: 'Photos' },
];
const FORM = { userId: 'u1', jobId: 'j1', templateId: 'coc' };

async function main() {
    await run('every role can open the signed-in home, and a technician still only their own pages', () => {
        for (const role of ['ADMIN', 'OFFICE', 'DISPATCHER', 'CSR', 'SALES', 'ACCOUNTANT', 'TECHNICIAN']) assert.ok(canOpenPath(role, '/home'), role);
        assert.equal(canOpenPath('TECHNICIAN', '/invoices'), false);
    });

    await run('the free quote maker adds VAT only for a VAT-registered business', () => {
        const lines = [{ id: 1, description: 'Geyser', qty: '2', price: '1 250,50' }];
        assert.equal(buildQuote({ ...EMPTY_DRAFT, lines }).totalCents, 250100);
        assert.equal(buildQuote({ ...EMPTY_DRAFT, lines, vatRegistered: true }).totalCents, 287615);
    });

    await run('up next: work under way, then the emergency, then today by time, never overdue', () => {
        const overdue = job('overdue', { scheduledStart: at(11) });
        const early = job('early');
        const late = job('late', { scheduledStart: at(12, 14) });
        const emergency = job('emergency', { priority: 'EMERGENCY', scheduledStart: at(12, 16) });
        const driving = job('driving', { status: 'EN_ROUTE', scheduledStart: at(11) });
        assert.equal(next(overdue, late, early, emergency, driving), 'driving');
        assert.equal(next(overdue, late, early, emergency), 'emergency');
        assert.equal(next(overdue, late, early), 'early');
        assert.equal(next(overdue, job('tomorrow', { scheduledStart: at(13) })), 'tomorrow');
        assert.equal(next(overdue, job('unplanned', { priority: 'EMERGENCY', scheduledStart: null }), early), 'unplanned');
        assert.equal(next(overdue, job('done', { status: 'COMPLETED' })), null);
        assert.equal(next(job('old emergency', { priority: 'EMERGENCY', scheduledStart: at(11) }), early), 'early');
    });

    await run('up next: the job he arrived at last wins over one he forgot to close', () => {
        const forgotten = job('forgotten', { status: 'ON_SITE', actualStart: at(11) });
        const current = job('current', { status: 'ON_SITE', actualStart: at(12) });
        assert.equal(next(forgotten, current), 'current');
    });

    await run('a paused job resumes on site; driving there is a separate choice', () => {
        const paused = job('p', { status: 'PAUSED' });
        assert.deepEqual(getPrimaryAction(paused), { label: 'Resume', nextStatus: 'ON_SITE' });
        assert.deepEqual(getSecondaryAction(paused), { label: 'Drive to site', nextStatus: 'EN_ROUTE' });
    });

    await run('time on site counts from arrival, not from Start route', () => {
        const drove = clockAfterTap(null, 'EN_ROUTE', at(12, 7));
        const arrived = clockAfterTap(drove, 'ON_SITE', at(12, 8));
        assert.deepEqual(arrived, { travelSeconds: 3600, onSiteSeconds: 0, running: { type: 'WRENCH', since: at(12, 8) } });
        assert.equal(clockAfterTap(arrived, 'ON_SITE', at(12, 9)).running?.since, at(12, 8));
        assert.deepEqual(clockAfterTap(arrived, 'PAUSED', at(12, 10)), { travelSeconds: 3600, onSiteSeconds: 7200, running: null });

        const since = new Date(Date.now() - 5 * 60_000).toISOString();
        const onSite = job('s', { status: 'ON_SITE', actualStart: at(1), timeSplit: { travelSeconds: 0, onSiteSeconds: 0, running: { type: 'WRENCH', since } } });
        assert.equal(getJobTiming(onSite), 'On site for 5 minutes');
        assert.equal(getJobTiming({ ...onSite, timeSplit: null }), 'On site');
    });

    await run('a clock left running overnight stops at 12 hours and can be started again', () => {
        const since = new Date(Date.now() - 20 * 3_600_000).toISOString();
        const now = new Date().toISOString();
        const running = { travelSeconds: 0, onSiteSeconds: 0, running: { type: 'WRENCH' as const, since } };
        const overnight = job('n', { status: 'ON_SITE', timeSplit: running });
        assert.equal(clockStopped(overnight), true);
        assert.equal(getJobTiming(overnight), 'On site');
        assert.deepEqual(getSecondaryAction(overnight), { label: 'Back on site', nextStatus: 'ON_SITE' });

        const back = clockAfterTap(running, 'ON_SITE', now);
        assert.deepEqual(back, { travelSeconds: 0, onSiteSeconds: 12 * 3600, running: { type: 'WRENCH', since: now } });
        assert.equal(getSecondaryAction({ ...overnight, timeSplit: back })?.nextStatus, 'PAUSED');

        const cut = { travelSeconds: 0, onSiteSeconds: 12 * 3600, running: null, stopped: true };
        assert.equal(getSecondaryAction({ ...overnight, timeSplit: cut })?.label, 'Back on site');
        assert.equal(clockStopped({ ...overnight, timeSplit: { ...cut, stopped: false } }), false);
    });

    await run('money taken on site is described without guessing the amount', () => {
        const text = (amount: number | null, method: 'CASH' | 'EFT' | 'CARD_MACHINE') => sitePaymentText({ amount, method, takenBy: 'Themba' }).replace(/\s/g, ' ');
        assert.equal(text(500, 'CASH'), 'Themba holds R 500,00 cash, not on an invoice yet');
        assert.equal(text(null, 'CASH'), 'Themba holds cash, not on an invoice yet. The amount was not typed in');
        assert.equal(text(500, 'EFT'), 'Themba recorded an EFT of R 500,00, not on an invoice yet');
        assert.equal(text(null, 'CARD_MACHINE'), 'Themba took a payment by card machine, not on an invoice yet. The amount was not typed in');
    });

    await run('never claims the customer was told while nothing can be sent', () => {
        assert.match(customerHint('ON_SITE', { canSend: true, unsent: false })!, /was notified/);
        assert.equal(customerHint('ON_SITE', { canSend: false, unsent: false }), null);
        assert.match(customerHint('EN_ROUTE', { canSend: true, unsent: true })!, /hasn't been told/);
    });

    await run('answers that cannot be right are refused on the phone', () => {
        const today = '2027-01-12';
        const values = { ...startingValues(COC), rating: '63' };
        assert.equal(firstProblem(COC, values, today), null);
        assert.deepEqual(firstProblem(COC, { ...values, rating: '-100' }, today), { fieldId: 'rating', message: "“Main switch rating” can't be less than 0" });
        assert.equal(firstProblem(COC, { ...values, date: '2027-01-13' }, today)?.fieldId, 'date');
        assert.equal(firstProblem(COC, { ...values, date: today }, today), null);
        assert.equal(limitProblem(COC[3], [{ ohm: '0,2' }, { ohm: '-0,2' }], today), "Row 2: Earth can't be less than 0");
        assert.equal(todayIn('Africa/Johannesburg', new Date('2027-01-11T22:30:00Z')), '2027-01-12');
        assert.equal(todayIn('nonsense', new Date('2027-01-11T22:30:00Z')), '2027-01-12');
    });

    await run('saved answers only come back where they still fit the form', () => {
        const values = startingValues(COC, { rating: 63, supply: 'Six phase', gone: 'x', tests: [{ ohm: 0.2, gone: 1 }], photos: [{ blobId: 'b1' }, { photoId: 'p' }] });
        assert.deepEqual(values, { rating: '63', date: '', supply: '', tests: [{ ohm: '0.2' }], photos: [{ blobId: 'b1' }] });
        assert.equal(firstProblem(COC, values, '2027-01-12'), null);
    });

    await run('a draft belongs to one person, one job and one form, and runs out', async () => {
        const { saved, drafts } = memoryDrafts();
        await drafts.save(FORM, { rating: '63', photos: [{ blobId: 'b1' }] }, false);
        assert.equal((await drafts.load(FORM, false))?.values.rating, '63');
        assert.equal(await drafts.load({ ...FORM, jobId: 'j2' }, false), null);
        assert.equal(await drafts.load(FORM, true), null, 'not mixed into the correction of a voided form');

        signedIn = 'u2';
        assert.equal(await drafts.load(FORM, false), null);
        assert.equal(await drafts.load({ ...FORM, userId: 'u2' }, false), null);
        await drafts.save(FORM, { rating: 'x' }, false);
        signedIn = 'u1';
        assert.equal((await drafts.load(FORM, false))?.values.rating, '63');

        assert.deepEqual(await drafts.sweep(), []);
        for (const d of saved.values()) d.savedAt -= 15 * 24 * 3600_000;
        assert.equal(await drafts.load(FORM, false), null);
        assert.deepEqual(await drafts.sweep(), ['b1']);
        assert.equal(saved.size, 0);
    });

    await run('a submitted form leaves no draft behind', async () => {
        const { saved, drafts } = memoryDrafts();
        const { act } = phone(drafts);
        await drafts.save(FORM, { rating: '63' }, false);
        act(OFFLINE_KEYS.formSubmit, { jobId: 'j1', templateId: 'coc', data: { rating: '63' } });
        await wait(50);
        assert.equal(calls.length, 1);
        assert.equal(saved.size, 0);
    });

    await run('a form refused after waiting keeps its reason and gives its answers back', async () => {
        const { saved, drafts } = memoryDrafts();
        const { qc, act } = phone(drafts);
        server = () => refuse(400, "\"Date of test\" can't be in the future");
        act(OFFLINE_KEYS.formSubmit, { jobId: 'j1', templateId: 'coc', data: { date: '2027-02-12' }, detached: true });
        await wait(50);
        assert.equal((await drafts.load(FORM, false))?.values.date, '2027-02-12');

        const reopened = new QueryClient();
        hydrate(reopened, JSON.parse(JSON.stringify(dehydrate(qc, { shouldDehydrateMutation: () => true }))));
        const [failed] = reopened.getMutationCache().getAll();
        assert.equal(failed.state.status, 'error');
        assert.match((failed.state.failureReason as any).response.data.message, /can't be in the future/);

        server = () => ({});
        act(OFFLINE_KEYS.formSubmit, { jobId: 'j1', templateId: 'coc', data: { date: '2027-01-12' } });
        await wait(50);
        assert.equal(qc.getMutationCache().getAll().filter((m) => m.state.status === 'error').length, 0, 'the refused one is gone');
        assert.equal(saved.size, 0);
    });

    await run('a quantity changed before the line was sent travels with it', async () => {
        const { qc, act, lines } = phone();
        server = ({ body }) => ({ data: { item: { id: 'li1', quantity: body.quantity } } });
        onlineManager.setOnline(false);
        act(OFFLINE_KEYS.lineItemAdd, { jobId: 'j1', name: 'Cable', quantity: 1, unitPrice: 0, type: 'MATERIAL', tempId: 'temp-1' });
        await wait(20);
        assert.equal(savedLineItemId(qc, 'temp-1'), null);
        changeUnsentQuantity(qc, 'temp-1', 45.5);
        assert.equal(lines()[0].quantity, 45.5);
        onlineManager.setOnline(true);
        void qc.resumePausedMutations();
        await wait(50);
        assert.deepEqual(calls.map((c) => [c.method, c.body.quantity]), [['post', 45.5]]);
        assert.equal(savedLineItemId(qc, 'temp-1'), 'li1');
    });

    await run('a quantity changed while the line is being sent follows it with the real id', async () => {
        const { qc, act, lines } = phone();
        act(OFFLINE_KEYS.lineItemAdd, { jobId: 'j1', name: 'Cable', quantity: 1, unitPrice: 0, type: 'MATERIAL', tempId: 'temp-1' });
        act(OFFLINE_KEYS.status, { jobId: 'j1', status: 'COMPLETED' });
        // First reply is lost; the replayed add answers with the quantity it was first sent with.
        let tries = 0;
        server = async ({ method }) => {
            if (method !== 'post') return {};
            await wait(30);
            if (++tries === 1) throw new Error('timeout');
            return { data: { item: { id: 'li1', quantity: 1 } } };
        };
        await wait(10);
        changeUnsentQuantity(qc, 'temp-1', 45);
        await wait(150);
        assert.deepEqual(calls.map((c) => [c.method, c.url.split('/').slice(3).join('/')]), [
            ['post', 'line-items'],
            ['post', 'line-items'],
            ['patch', 'line-items/li1/quantity'],
            ['patch', 'status'],
        ]);
        assert.equal(calls[2].body.quantity, 45);
        assert.equal(calls[0].key, calls[1].key);
        assert.deepEqual([lines()[0].id, lines()[0].quantity, lines()[0].pending], ['li1', 45, false]);
    });

    await run('Retry all sends everything again once, in the order it was tapped', async () => {
        const { qc, act } = phone();
        server = () => refuse(403, 'Not your job');
        for (const message of ['one', 'two', 'three']) act(OFFLINE_KEYS.note, { jobId: 'j1', message });
        await wait(80);
        const first = calls.map((c) => c.key);
        calls = [];
        server = () => wait(10).then(() => ({}));
        retryAllFieldWork(qc);
        await wait(120);
        assert.deepEqual(calls.map((c) => c.body.message), ['one', 'two', 'three']);
        assert.deepEqual(calls.map((c) => c.key), first);
    });

    await run('queued work remembers which job it was for', async () => {
        const { qc, act } = phone();
        const m = act(OFFLINE_KEYS.note, { jobId: 'j1', message: 'x' });
        assert.equal((m.state.variables as any).jobLabel, 'Burst geyser · J-00012');
        assert.equal(jobLabel(qc, 'other'), undefined);
        await wait(20);
        assert.equal('jobLabel' in calls[0].body, false);
    });
}

main().then(
    () => process.exit(0),
    (e) => {
        console.error(e);
        process.exit(1);
    },
);
