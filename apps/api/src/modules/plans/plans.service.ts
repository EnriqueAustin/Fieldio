import { StatusCodes } from 'http-status-codes';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { PLANS, isReadOnly } from './plan';

const billingSelect = { plan: true, userLimit: true, billingStatus: true, trialEndsAt: true } as const;

/** Deactivated people keep their history but free up their place. */
const countSeats = (companyId: string) =>
    prisma.user.count({ where: { companyId, status: { in: ['ACTIVE', 'INVITED'] } } });

export const plansService = {
    /** `seats` is left out for technicians, who only need to know the account is read-only. */
    getState: async (companyId: string, includePlan: boolean) => {
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: billingSelect });
        if (!company) throw new AppError('Company not found', StatusCodes.NOT_FOUND);
        const readOnly = isReadOnly(company);
        if (!includePlan) return { readOnly };
        return {
            readOnly,
            status: company.billingStatus,
            planName: company.plan ? PLANS[company.plan].name : null,
            trialEndsAt: company.billingStatus === 'TRIAL' ? company.trialEndsAt : null,
            userLimit: company.userLimit,
            usersActive: await countSeats(companyId),
        };
    },

    /** Call before adding or reactivating someone. */
    assertSeatFree: async (companyId: string) => {
        const company = await prisma.company.findUnique({ where: { id: companyId }, select: billingSelect });
        if (company?.userLimit == null) return;
        if ((await countSeats(companyId)) < company.userLimit) return;
        const people = `${company.userLimit} ${company.userLimit === 1 ? 'person' : 'people'}`;
        throw new AppError(
            `Your ${company.plan ? `${PLANS[company.plan].name} plan` : 'plan'} covers ${people}. Deactivate someone or ask Fieldio to move you to a bigger plan.`,
            StatusCodes.CONFLICT,
            true,
            'USER_LIMIT',
        );
    },
};
