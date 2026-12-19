import { unpricedLineItemIds } from '../jobs/line-pricing';

/** How many of the given job lines a technician added that the office has not priced yet. */
export const countUnpricedLines = async (companyId: string, jobId: string, lineIds: string[]): Promise<number> => {
    if (lineIds.length === 0) return 0;
    const unpriced = await unpricedLineItemIds(companyId, jobId);
    return lineIds.filter((id) => unpriced.has(id)).length;
};

export const unpricedMessage = (n: number) => `${n} line${n === 1 ? '' : 's'} still need${n === 1 ? 's' : ''} a price`;
