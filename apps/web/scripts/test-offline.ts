import assert from 'node:assert/strict';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import api from '../src/lib/api';
import {
    OFFLINE_KEYS,
    discardFieldMutation,
    isWaitingForAccount,
    keepUnsentForms,
    keepUnsentJobs,
    keepUnsentVanStock,
    registerOfflineMutationDefaults,
} from '../src/lib/offline-mutations';

type Call = { url: string; body: any; key: string; tappedAt?: string };
let readOnly = false;
let sent: Call[] = [];
let tries = 0;
api.interceptors.request.clear();
api.interceptors.response.clear();
api.defaults.adapter = async (config: any) => {
    tries += 1;
    if (readOnly) throw { response: { status: 402, data: { message: 'read-only' } } };
    sent.push({ url: config.url, body: config.data && JSON.parse(config.data), key: config.headers['Idempotency-Key'], tappedAt: config.headers['X-Tapped-At'] });
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
};

const JOBS = ['technician-assigned-jobs', 'u1'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function phone() {
    const qc = new QueryClient();
    registerOfflineMutationDefaults(qc);
    // Real delays, 100 times faster.
    for (const key of Object.values(OFFLINE_KEYS)) {
        const d = qc.getMutationDefaults(key);
        const delay = d.retryDelay as (n: number, e: unknown) => number;
        qc.setMutationDefaults(key, { ...d, retryDelay: (n: number, e: any) => delay(n, e) / 100 });
    }
    qc.setQueryData(JOBS, [{ id: 'j1', status: 'ASSIGNED', notes: [] }, { id: 'j2', status: 'ASSIGNED', notes: [] }]);
    const errors: any[] = [];
    const act = (key: readonly string[], variables: any) => {
        const m = qc.getMutationCache().build(qc, qc.defaultMutationOptions({ mutationKey: key as any, onError: (e: any) => void errors.push(e) }));
        void m.execute(variables).catch(() => undefined);
        return m;
    };
    return { qc, act, errors };
}

const run = async (name: string, fn: () => Promise<void>) => {
    readOnly = false;
    sent = [];
    tries = 0;
    await fn();
    console.log(`PASS ${name}`);
};

async function main() {
    await run('work that waited is sent with the time it was tapped', async () => {
        const { act } = phone();
        readOnly = true;
        const before = Date.now();
        act(OFFLINE_KEYS.note, { jobId: 'j1', message: 'done' });
        await wait(150);
        const after = Date.now();
        readOnly = false;
        await wait(700);
        assert.equal(sent.length, 1);
        const tapped = Date.parse(sent[0].tappedAt!);
        assert.ok(tapped >= before && tapped <= after - 100);
    });

    await run('work refused by a read-only account waits, then sends once and in order', async () => {
        const { qc, act, errors } = phone();
        readOnly = true;
        act(OFFLINE_KEYS.status, { jobId: 'j1', status: 'EN_ROUTE' });
        await wait(50);
        act(OFFLINE_KEYS.status, { jobId: 'j1', status: 'ON_SITE' });
        act(OFFLINE_KEYS.fieldPayment, { jobId: 'j1', method: 'CASH', amount: 500 });
        await wait(700);
        assert.equal(isWaitingForAccount(qc), true);
        assert.equal(errors.length, 0, 'never reported as failed');
        assert.ok(tries >= 2 && tries <= 4, `only the first in line knocks (${tries})`);
        readOnly = false;
        await wait(500);
        assert.deepEqual(sent.map((c) => c.body.status ?? c.body.method), ['EN_ROUTE', 'ON_SITE', 'CASH']);
        assert.equal(new Set(sent.map((c) => c.key)).size, 3);
        assert.equal(isWaitingForAccount(qc), false);
    });

    await run('a refresh keeps waiting work on screen, and takes the server version once it is sent', async () => {
        const { qc, act } = phone();
        readOnly = true;
        act(OFFLINE_KEYS.status, { jobId: 'j1', status: 'EN_ROUTE' });
        act(OFFLINE_KEYS.expense, { jobId: 'j1', description: 'Parts', amount: 10, category: 'PARTS_PURCHASE' });
        act(OFFLINE_KEYS.formSubmit, { jobId: 'j1', templateId: 'coc', data: {} });
        act(OFFLINE_KEYS.vanStockUse, { vanId: 'v1', itemId: 'i1', jobId: 'j1', quantity: 2 });
        await wait(50);
        const fresh = [{ id: 'j1', status: 'ASSIGNED' }, { id: 'j2', status: 'PAUSED' }];
        const merged = keepUnsentJobs(qc, JOBS, fresh) as any[];
        assert.deepEqual(merged.map((j) => j.status), ['EN_ROUTE', 'PAUSED']);
        assert.equal(merged[0].myExpenses.length, 1);
        assert.equal(keepUnsentForms(qc, 'j1', { submissions: [] as any[] }).submissions[0].pending, true);
        assert.equal(keepUnsentForms(qc, 'j2', { submissions: [] as any[] }).submissions.length, 0);
        assert.equal(keepUnsentVanStock(qc, 'v1', [{ id: 'i1', quantity: 5 }])[0].quantity, 3);
        for (const m of qc.getMutationCache().getAll()) discardFieldMutation(qc, m);
        assert.deepEqual(keepUnsentJobs(qc, JOBS, fresh), fresh);
    });

    await run('discarded work is never sent and does not block the rest', async () => {
        const { qc, act, errors } = phone();
        readOnly = true;
        const payment = act(OFFLINE_KEYS.fieldPayment, { jobId: 'j1', method: 'CASH' });
        await wait(50);
        act(OFFLINE_KEYS.note, { jobId: 'j1', message: 'after' });
        await wait(50);
        discardFieldMutation(qc, payment);
        readOnly = false;
        await wait(700);
        assert.deepEqual(sent.map((c) => c.body.message), ['after']);

        readOnly = true;
        const alone = act(OFFLINE_KEYS.fieldPayment, { jobId: 'j1', method: 'EFT' });
        await wait(50);
        discardFieldMutation(qc, alone);
        readOnly = false;
        await wait(700);
        assert.equal(sent.length, 1);
        assert.ok(errors.every((e) => e.response.status === 499));
    });

    await run('a form whose photo is gone fails for good instead of blocking the queue', async () => {
        const { act, errors } = phone();
        act(OFFLINE_KEYS.formSubmit, { jobId: 'j1', templateId: 'coc', data: { p: [{ blobId: 'gone' }] } });
        act(OFFLINE_KEYS.status, { jobId: 'j1', status: 'COMPLETED' });
        await wait(300);
        assert.match(errors[0].response.data.message, /photo for this form is missing/);
        assert.deepEqual(sent.map((c) => c.body.status), ['COMPLETED']);
    });

    await run('work with no signal still queues and sends in order', async () => {
        const { qc, act } = phone();
        onlineManager.setOnline(false);
        act(OFFLINE_KEYS.status, { jobId: 'j1', status: 'EN_ROUTE' });
        act(OFFLINE_KEYS.status, { jobId: 'j1', status: 'ON_SITE' });
        await wait(50);
        assert.equal(tries, 0);
        onlineManager.setOnline(true);
        await wait(50);
        void qc.resumePausedMutations();
        await wait(50);
        assert.deepEqual(sent.map((c) => c.body.status), ['EN_ROUTE', 'ON_SITE']);
    });
}

main().then(
    () => process.exit(0),
    (e) => {
        console.error(e);
        process.exit(1);
    },
);
