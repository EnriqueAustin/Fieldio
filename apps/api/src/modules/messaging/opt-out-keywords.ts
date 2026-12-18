import { prisma } from '@fieldio/database';
import { logger } from '../../utils/logger';
import {
    optOutConfirmation,
    parseOptKeyword,
    setPhoneOptOut,
    type OptKeyword,
} from '../../services/notifications/opt-out';

export type OptKeywordResult = { keyword: OptKeyword; confirmation: string | null; companyIds: string[] };

/**
 * Applies an inbound STOP/START to the customers with that number: in one
 * company, or in every company when `companyId` is null because the message
 * came in on the shared platform number all tenants send from. `confirmation`
 * is set only when something changed, so a provider retrying the webhook never
 * sends the customer a second confirmation.
 */
export const applyOptKeyword = async (params: {
    companyId: string | null;
    phone: string;
    body: unknown;
}): Promise<OptKeywordResult | null> => {
    const keyword = parseOptKeyword(params.body);
    if (!keyword) return null;

    const companyIds = await setPhoneOptOut(params.companyId, params.phone, keyword === 'STOP');
    logger.info(
        { companyId: params.companyId ?? 'platform', keyword, companies: companyIds.length },
        'Inbound messaging opt-out keyword'
    );
    if (companyIds.length === 0) return { keyword, confirmation: null, companyIds };

    const company = companyIds.length === 1
        ? await prisma.company.findFirst({ where: { id: companyIds[0] }, select: { name: true } })
        : null;
    return { keyword, confirmation: optOutConfirmation(keyword, company?.name ?? 'us'), companyIds };
};
