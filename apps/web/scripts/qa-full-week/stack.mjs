// Runs isolated QA "lanes" for the full-week simulation: each has its own API (with a
// movable clock), web app and database. Photo storage (qa-s3 on :9100) is shared.
//   node scripts/qa-full-week/stack.mjs [first-lane] [last-lane]
// Needs a build made with NEXT_DIST_DIR=.next-qa NEXT_PUBLIC_API_URL=http://localhost:3021.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lanePorts } from './lib.mjs';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const api = resolve(web, '../api');
const root = resolve(web, '../..');
const [first = 0, last = first] = process.argv.slice(2).map(Number);

const BUILT_FOR = 'localhost:3021';
function laneBuild(lane, apiPort) {
    const dist = `.next-qa-${lane}`;
    rmSync(join(web, dist), { recursive: true, force: true });
    cpSync(join(web, '.next-qa'), join(web, dist), { recursive: true, filter: (p) => !/[\\/]cache$/.test(p) });
    const walk = (dir) => {
        for (const name of readdirSync(dir)) {
            const p = join(dir, name);
            if (statSync(p).isDirectory()) walk(p);
            else if (/\.(js|json|html|rsc|body|meta)$/.test(name)) {
                const s = readFileSync(p, 'utf8');
                if (s.includes(BUILT_FOR) || s.includes('".next-qa"')) {
                    writeFileSync(p, s.replaceAll(BUILT_FOR, `localhost:${apiPort}`).replaceAll('".next-qa"', `"${dist}"`));
                }
            }
        }
    };
    walk(join(web, dist));
    return dist;
}

const children = [];
const start = (label, cwd, args, env) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (d) => {
            for (const line of String(d).split('\n')) if (/error|warn|ready|running|"level":(40|50|60)/i.test(line)) console.log(`[${label}] ${line.slice(0, 1500)}`);
        });
    }
    child.on('exit', (code) => console.log(`[${label}] exited ${code}`));
    children.push(child);
};
const stop = () => children.forEach((c) => c.kill());
process.on('SIGINT', () => (stop(), process.exit()));
process.on('SIGTERM', () => (stop(), process.exit()));
process.on('exit', stop);

for (let lane = first; lane <= last; lane++) {
    const p = lanePorts(lane);
    execFileSync(process.execPath, [join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
        cwd: join(root, 'packages/database'),
        env: { ...process.env, DATABASE_URL: p.databaseUrl },
        stdio: 'ignore',
    });
    const none = Object.fromEntries(
        ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'WHATSAPP_API_TOKEN', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'SENTRY_DSN', 'GOOGLE_MAPS_KEY'].map((k) => [k, '']),
    );
    start(`api${lane}`, api, ['--import', 'tsx', 'scripts/qa-clock-server.ts'], {
        ...none,
        PORT: String(p.apiPort),
        QA_CLOCK_PORT: String(p.clockPort),
        DATABASE_URL: p.databaseUrl,
        API_URL: p.api,
        WEB_URL: p.web,
        CLIENT_IP_HEADER: 'x-qa-ip',
        S3_ENDPOINT: 'http://localhost:9100',
        S3_BUCKET: 'fieldio-qa',
        S3_ACCESS_KEY_ID: 'qa-local',
        S3_SECRET_ACCESS_KEY: 'qa-local-not-a-secret',
    });
    start(`web${lane}`, web, [join(root, 'node_modules/next/dist/bin/next'), 'start', '-p', String(p.webPort)], { NEXT_DIST_DIR: laneBuild(lane, p.apiPort) });
}
