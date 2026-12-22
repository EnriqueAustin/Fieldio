/**
 * Create a company and its first admin login (public sign-up stays closed for
 * a hand-held soft launch).
 *
 *   Production (inside the API container):
 *     docker compose -f docker-compose.prod.yml --env-file .env.prod exec api \
 *       node dist/create-company.js --company "Mthembu Plumbing" --email owner@mthembu.co.za \
 *       --first Sipho --last Mthembu --plan team --trade plumbing
 *   Local:
 *     npx tsx scripts/create-company.ts --company "..." --email ... --first ... --last ...
 *
 * Starts a 14-day trial on the Team plan unless told otherwise:
 *   --plan solo|team|crew   --trial-days 14   --trade plumbing|electrical (loads the starter pack)
 * Use set-plan.ts to change the plan or mark the company as paid later.
 *
 * Prints a temporary password once. Ask the owner to change it after signing in
 * (Settings → My Account), or use "Forgot password" to set their own.
 */
import { randomBytes } from 'node:crypto';
import { prisma } from '@fieldio/database';
import { authService } from '../src/modules/auth/auth.service';
import { PLANS, TRIAL_DAYS, newTrial, type PlanKey } from '../src/modules/plans/plan';
import { starterPackService } from '../src/modules/starter-pack/starter-pack.service';

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
    const companyName = arg('company')?.trim();
    const email = arg('email')?.trim().toLowerCase();
    const firstName = arg('first')?.trim() || undefined;
    const lastName = arg('last')?.trim() || undefined;
    if (!companyName || !email) {
        console.error('Usage: --company "Company name" --email owner@example.co.za [--first Name --last Surname] [--plan solo|team|crew] [--trial-days 14] [--trade plumbing|electrical]');
        process.exit(2);
    }

    const plan = (arg('plan') ?? 'team').toUpperCase() as PlanKey;
    const trialDays = Number(arg('trial-days') ?? TRIAL_DAYS);
    const trade = arg('trade')?.toLowerCase();
    if (!(plan in PLANS)) throw new Error('--plan must be solo, team or crew');
    if (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 365) throw new Error('--trial-days must be from 1 to 365');
    if (trade && trade !== 'plumbing' && trade !== 'electrical') throw new Error('--trade must be plumbing or electrical');

    // 16 chars from a URL-safe alphabet: strong, and easy to read out by phone.
    // Must satisfy the sign-up rule (upper, lower and a digit).
    let password = '';
    do {
        password = randomBytes(12).toString('base64url');
    } while (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password));
    const { company, user } = await authService.register(
        { companyName, email, password, firstName, lastName },
        newTrial(plan, trialDays),
    );

    console.log('\nCompany created');
    console.log(`  Company:  ${company.name}  (${company.id})`);
    console.log(`  Login:    ${user.email}`);
    console.log(`  Password: ${password}   <- shown once; ask them to change it`);
    console.log(`  Plan:     ${PLANS[plan].name}, up to ${PLANS[plan].userLimit} ${PLANS[plan].userLimit === 1 ? 'person' : 'people'}, ${trialDays}-day trial`);
    console.log(`  Booking page: ${process.env.WEB_URL ?? 'https://app.your-domain'}/book/${company.id}\n`);

    // After the password is on screen: it can't be shown again if this fails.
    if (trade) {
        await starterPackService.apply(company.id, trade);
        console.log(`Starter pack added: ${trade} (guide prices: ask them to set their own before quoting)\n`);
    }
}

main()
    .catch((err) => {
        console.error(err?.message ?? err);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
