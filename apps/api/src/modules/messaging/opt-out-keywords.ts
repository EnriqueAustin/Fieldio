import { prisma } from '@fieldio/database';
import { logger } from '../../utils/logger';
import {
    optOutConfirmation,
    parseOptKeyword,
    setPhoneOptOut,
    type OptKeyword,
} from '../../services/notifications/opt-out';

export type OptKeywordResult = { keyword: OptKeyword; confirmation: string | null };

/**
 * Applies an inbound STOP/START to every customer of the company with that
 * number. `confirmation` is set only when something changed, so a provider
 * retrying the webhook never sends the customer a second confirmation.
 */
export const applyOptKeyword = async (params: {
    companyId: string;
    phone: string;
    body: unknown;
}): Promise<OptKeywordResult | null> => {
    const keyword = parseOptKeyword(params.body);
    if (!keyword) return null;

    const changed = await setPhoneOptOut(params.companyId, params.phone, keyword === 'STOP');
    logger.info({ companyId: params.companyId, keyword, changed }, 'Inbound messaging opt-out keyword');
    if (changed === 0) return { keyword, confirmation: null };

    const company = await prisma.company.findFirst({ where: { id: params.companyId }, select: { name: true } });
    return { keyword, confirmation: optOutConfirmation(keyword, company?.name ?? 'us') };
};
