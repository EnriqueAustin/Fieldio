import { StatusCodes } from 'http-status-codes';
import type { Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { config } from '../../config/env';
import { AppError } from '../../middleware/error';
import { PLANS, isReadOnly } from './plan';

const billingSelect = { plan: true, userLimit: true, billingStatus: true, trialEndsAt: true } as const;

/** Deactivated people keep their history but free up their place. */
const countSeats = (companyId: string, db: Prisma.TransactionClient = prisma) =>
    db.user.count({ where: { companyId, status: { in: ['ACTIVE', 'INVITED'] } } });

async function assertSeatFree(companyId: string, db: Prisma.TransactionClient) {
    const company = await db.company.findUnique({ where: { id: companyId }, select: billingSelect });
    if (company?.userLimit == null) return;
    if ((await countSeats(companyId, db)) < company.userLimit) return;
    const people = `${company.userLimit} ${company.userLimit === 1 ? 'person' : 'people'}`;
    throw new AppError(
        `Your ${company.plan ? `${PLANS[company.plan].name} plan` : 'plan'} covers ${people}. Deactivate someone or ask Fieldio to move you to a bigger plan.`,
        StatusCodes.CONFLICT,
        true,
        'USER_LIMIT',
    );
}

export const plansService = {
    /** `seats` is left out for technicians, who only need to know the account is read-only. */
    getState: async (companyId: string, includePlan: boolean) => {
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: billingSelect });
        if (!company) throw new AppError('Company not found', StatusCodes.NOT_FOUND);
        const readOnly = isReadOnly(company);
        if (!includePlan) return { readOnly };
        return {
            readOnly,
            contact: { email: config.FIELDIO_CONTACT_EMAIL ?? null, phone: config.FIELDIO_CONTACT_PHONE ?? null },
            status: company.billingStatus,
            planName: company.plan ? PLANS[company.plan].name : null,
            trialEndsAt: company.billingStatus === 'TRIAL' ? company.trialEndsAt : null,
            userLimit: company.userLimit,
            usersActive: await countSeats(companyId),
        };
    },

    /** Adds or reactivates someone if the plan has room. Touching the company row first makes simultaneous requests take turns. */
    takeSeat: async <T>(companyId: string, write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
        prisma.$transaction(async (tx) => {
            await tx.company.update({ where: { id: companyId }, data: { updatedAt: new Date() } });
            await assertSeatFree(companyId, tx);
            return write(tx);
        }),
};
