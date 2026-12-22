/**
 * QA only: the real API with a movable clock, so a simulated week crosses real
 * day boundaries (trials lapse, quotes age, hours land on the right day).
 * Started by apps/web/scripts/qa-full-week/stack.mjs, never on its own.
 *
 *   GET  /              { now }
 *   POST /?at=<iso>     move the clock, then run the schedulers that became due
 *   POST /?tick=1       run every background scheduler once
 */
import { createServer } from 'node:http';
import { prisma } from '@fieldio/database';

if (process.env.NODE_ENV === 'production') throw new Error('The QA clock never runs in production');
if (!/localhost:\d+\/[^/?]*qa[^/?]*(\?|$)/.test(process.env.DATABASE_URL ?? '')) throw new Error('DATABASE_URL must point at a local QA database');

const RealDate = Date;
const realNow = Date.now.bind(Date);
let offset = 0;
globalThis.Date = new Proxy(RealDate, {
    construct: (target, args) => (args.length ? Reflect.construct(target, args) : new target(realNow() + offset)),
    apply: () => new RealDate(realNow() + offset).toString(),
    get: (target, key) => (key === 'now' ? () => realNow() + offset : Reflect.get(target, key)),
});

const schedulers: (() => unknown)[] = [];
const realInterval = globalThis.setInterval;
globalThis.setInterval = ((fn: () => unknown, ms: number, ...rest: unknown[]) => {
    if (ms >= 60_000) schedulers.push(fn);
    return (realInterval as (...a: unknown[]) => NodeJS.Timeout)(fn, ms, ...rest);
}) as typeof setInterval;

/** Prisma's engine fills now()/@updatedAt from the real clock, so shift those columns in the database. */
async function installTriggers() {
    await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "_qa_clock" (id int PRIMARY KEY, offset_ms bigint NOT NULL)');
    await prisma.$executeRawUnsafe('INSERT INTO "_qa_clock" VALUES (1, 0) ON CONFLICT DO NOTHING');
    await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION qa_shift_now() RETURNS trigger AS $$
        DECLARE off interval; real_now timestamp := clock_timestamp() AT TIME ZONE 'UTC'; col text; j jsonb; v timestamp; patch jsonb := '{}';
        BEGIN
            SELECT offset_ms * interval '1 millisecond' INTO off FROM "_qa_clock" WHERE id = 1;
            IF off IS NULL OR off = interval '0' THEN RETURN NEW; END IF;
            j := to_jsonb(NEW);
            FOREACH col IN ARRAY TG_ARGV LOOP
                v := (j ->> col)::timestamp;
                IF v BETWEEN real_now - interval '2 minutes' AND real_now + interval '2 minutes' THEN
                    patch := patch || jsonb_build_object(col, v + off);
                END IF;
            END LOOP;
            IF patch = '{}' THEN RETURN NEW; END IF;
            RETURN jsonb_populate_record(NEW, patch);
        END $$ LANGUAGE plpgsql`);
    const tables = await prisma.$queryRawUnsafe<{ t: string; cols: string[] }[]>(`
        SELECT table_name::text AS t, array_agg(column_name::text) AS cols FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type LIKE 'timestamp%' AND table_name NOT LIKE '\\_%' GROUP BY 1`);
    for (const { t, cols } of tables) {
        await prisma.$executeRawUnsafe(
            `CREATE OR REPLACE TRIGGER zz_qa_shift BEFORE INSERT OR UPDATE ON "${t}" FOR EACH ROW EXECUTE FUNCTION qa_shift_now(${cols.map((c) => `'${c}'`).join(',')})`,
        );
    }
    const [row] = await prisma.$queryRawUnsafe<{ offset_ms: bigint }[]>('SELECT offset_ms FROM "_qa_clock" WHERE id = 1');
    offset = Number(row.offset_ms);
}

async function runSchedulers() {
    for (const run of schedulers) await run();
    await new Promise((done) => setTimeout(done, 1500));
}

async function main() {
    await installTriggers();
    createServer(async (req, res) => {
        const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
        const at = params.get('at');
        try {
            if (req.method === 'POST' && at) {
                offset = RealDate.parse(at) - realNow();
                if (Number.isNaN(offset)) throw new Error(`Bad time: ${at}`);
                await prisma.$executeRawUnsafe(`UPDATE "_qa_clock" SET offset_ms = ${Math.round(offset)} WHERE id = 1`);
            }
            if (req.method === 'POST' && (at || params.has('tick'))) await runSchedulers();
            res.end(JSON.stringify({ now: new Date().toISOString(), offset, schedulers: schedulers.length }));
        } catch (err) {
            res.statusCode = 500;
            res.end(String(err));
        }
    }).listen(Number(process.env.QA_CLOCK_PORT), '127.0.0.1');
    await import('../src/server');
}

void main();
