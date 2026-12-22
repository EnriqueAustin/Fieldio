/**
 * Show or change a company's plan, user limit and trial. Only Fieldio's operator
 * can run this; a company cannot change its own plan in the app.
 *
 *   Production (inside the API container):
 *     docker compose -f docker-compose.prod.yml --env-file .env.prod exec api \
 *       node dist/set-plan.js --company <company id or owner email> [changes]
 *   Local:
 *     npx tsx scripts/set-plan.ts --company <id or email> [changes]
 *
 * Changes (leave them all out to only look):
 *   --plan solo|team|crew   also sets that plan's user limit
 *   --users 8 | none        a different limit from the plan's own
 *   --paid                  paying customer: full access, no end date
 *   --trial-days 14         trial that ends that many days from today
 *   --unpaid                read-only now, nothing deleted
 */
import { prisma } from '@fieldio/database';
import { PLANS, isReadOnly, trialEnd, type PlanKey } from '../src/modules/plans/plan';

const args = process.argv.slice(2);
const has = (name: string) => args.includes(`--${name}`);
const arg = (name: string) => (has(name) ? args[args.indexOf(`--${name}`) + 1] : undefined);

const wholeNumber = (name: string, min: number, max: number) => {
    const n = Number(arg(name));
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
    return n;
};

async function main() {
    const target = arg('company')?.trim();
    if (!target) throw new Error('Usage: --company <id or owner email> [--plan solo|team|crew] [--users N|none] [--paid | --trial-days N | --unpaid]');
    if ([has('paid'), has('trial-days'), has('unpaid')].filter(Boolean).length > 1) {
        throw new Error('Use only one of --paid, --trial-days and --unpaid');
    }

    const company = target.includes('@')
        ? (await prisma.user.findUnique({ where: { email: target.toLowerCase() }, include: { company: true } }))?.company
        : await prisma.company.findUnique({ where: { id: target } });
    if (!company) throw new Error(`No company found for ${target}`);

    const data: { plan?: PlanKey; userLimit?: number | null; billingStatus?: 'TRIAL' | 'PAID' | 'UNPAID'; trialEndsAt?: Date | null } = {};
    if (has('plan')) {
        const plan = arg('plan')?.toUpperCase() as PlanKey;
        if (!(plan in PLANS)) throw new Error('--plan must be solo, team or crew');
        data.plan = plan;
        data.userLimit = PLANS[plan].userLimit;
    }
    if (has('users')) data.userLimit = arg('users') === 'none' ? null : wholeNumber('users', 1, 1000);
    if (has('paid')) Object.assign(data, { billingStatus: 'PAID', trialEndsAt: null });
    if (has('unpaid')) data.billingStatus = 'UNPAID';
    if (has('trial-days')) Object.assign(data, { billingStatus: 'TRIAL', trialEndsAt: trialEnd(wholeNumber('trial-days', 0, 365)) });

    const after = Object.keys(data).length > 0 ? await prisma.company.update({ where: { id: company.id }, data }) : company;
    const people = await prisma.user.count({ where: { companyId: company.id, status: { in: ['ACTIVE', 'INVITED'] } } });

    console.log(`\n${after.name}  (${after.id})`);
    console.log(`  Plan:    ${after.plan ? PLANS[after.plan].name : 'none'}`);
    console.log(`  People:  ${people} of ${after.userLimit ?? 'no limit'}`);
    console.log(`  Billing: ${after.billingStatus}${after.billingStatus === 'TRIAL' && after.trialEndsAt ? `, ends ${after.trialEndsAt.toISOString()}` : ''}`);
    console.log(`  Access:  ${isReadOnly(after) ? 'read-only' : 'full'}\n`);
    if (after.userLimit != null && people > after.userLimit) {
        console.log('  Over the limit: nobody is removed, but no one can be added until people are deactivated.\n');
    }
}

main()
    .catch((err) => {
        console.error(err?.message ?? err);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
