/**
 * Create a company and its first admin login (public sign-up stays closed for
 * a hand-held soft launch).
 *
 *   Production (inside the API container):
 *     docker compose -f docker-compose.prod.yml --env-file .env.prod exec api \
 *       node dist/create-company.js --company "Mthembu Plumbing" --email owner@mthembu.co.za \
 *       --first Sipho --last Mthembu
 *   Local:
 *     npx tsx scripts/create-company.ts --company "..." --email ... --first ... --last ...
 *
 * Prints a temporary password once. Ask the owner to change it after signing in
 * (Settings → My Account), or use "Forgot password" to set their own.
 */
import { randomBytes } from 'node:crypto';
import { prisma } from '@fieldio/database';
import { authService } from '../src/modules/auth/auth.service';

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
        console.error('Usage: --company "Company name" --email owner@example.co.za [--first Name --last Surname]');
        process.exit(2);
    }

    // 16 chars from a URL-safe alphabet: strong, and easy to read out by phone.
    // Must satisfy the sign-up rule (upper, lower and a digit).
    let password = '';
    do {
        password = randomBytes(12).toString('base64url');
    } while (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password));
    const { company, user } = await authService.register({ companyName, email, password, firstName, lastName });

    console.log('\nCompany created');
    console.log(`  Company:  ${company.name}  (${company.id})`);
    console.log(`  Login:    ${user.email}`);
    console.log(`  Password: ${password}   <- shown once; ask them to change it`);
    console.log(`  Booking page: ${process.env.WEB_URL ?? 'https://app.your-domain'}/book/${company.id}\n`);
}

main()
    .catch((err) => {
        console.error(err?.message ?? err);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
