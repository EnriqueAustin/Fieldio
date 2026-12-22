import type { Prisma } from '@prisma/client';

export const PLANS = {
    SOLO: { name: 'Solo', userLimit: 1 },
    TEAM: { name: 'Team', userLimit: 5 },
    CREW: { name: 'Crew', userLimit: 15 },
} as const;

export type PlanKey = keyof typeof PLANS;
export const TRIAL_DAYS = 14;

export type BillingState = {
    plan?: PlanKey | null;
    userLimit?: number | null;
    billingStatus?: 'TRIAL' | 'PAID' | 'UNPAID' | null;
    trialEndsAt?: Date | null;
};

/** A company can look but not change anything once its trial lapses unpaid, or its subscription is marked unpaid. */
export function isReadOnly(company: BillingState, now = new Date()): boolean {
    if (company.billingStatus === 'UNPAID') return true;
    return company.billingStatus === 'TRIAL' && !!company.trialEndsAt && company.trialEndsAt <= now;
}

/** The same rule as `isReadOnly`, inverted, as a filter: schedulers skip read-only companies. */
export const writableCompany = (now = new Date()): Prisma.CompanyWhereInput => ({
    OR: [
        { billingStatus: 'PAID' },
        { billingStatus: 'TRIAL', OR: [{ trialEndsAt: null }, { trialEndsAt: { gt: now } }] },
    ],
});

/** Trials run to the end of the last day, South African time (UTC+2, no daylight saving). */
export function trialEnd(days: number, now = new Date()): Date {
    const SAST_MS = 2 * 60 * 60 * 1000;
    const local = new Date(now.getTime() + SAST_MS);
    return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days, 23, 59, 59) - SAST_MS);
}

export const newTrial = (plan: PlanKey = 'TEAM', days: number = TRIAL_DAYS) => ({
    plan,
    userLimit: PLANS[plan].userLimit,
    billingStatus: 'TRIAL' as const,
    trialEndsAt: trialEnd(days),
});
