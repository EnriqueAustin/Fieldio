import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../middleware/error';

const LOOKUPS = {
    customerId: { label: 'Customer', find: (where: Scope) => prisma.customer.findFirst({ where, select: { id: true } }) },
    propertyId: { label: 'Property', find: (where: Scope) => prisma.property.findFirst({ where, select: { id: true } }) },
    propertyAssetId: { label: 'Property asset', find: (where: Scope) => prisma.propertyAsset.findFirst({ where, select: { id: true } }) },
    jobId: { label: 'Job', find: (where: Scope) => prisma.job.findFirst({ where, select: { id: true } }) },
    estimateId: { label: 'Quote', find: (where: Scope) => prisma.estimate.findFirst({ where, select: { id: true } }) },
    invoiceId: { label: 'Invoice', find: (where: Scope) => prisma.invoice.findFirst({ where, select: { id: true } }) },
    userId: { label: 'Team member', find: (where: Scope) => prisma.user.findFirst({ where, select: { id: true } }) },
    vanId: { label: 'Van', find: (where: Scope) => prisma.van.findFirst({ where, select: { id: true } }) },
    inventoryItemId: { label: 'Inventory item', find: (where: Scope) => prisma.inventoryItem.findFirst({ where, select: { id: true } }) },
    branchId: { label: 'Branch', find: (where: Scope) => prisma.branch.findFirst({ where, select: { id: true } }) },
};

type Scope = { id: string; companyId: string };
export type OwnedRefs = Partial<Record<keyof typeof LOOKUPS, string | null>>;

/**
 * Every id a client sends that gets linked to a record must pass through here (or an
 * equivalent company-scoped lookup). Another company's id looks the same as a missing one.
 */
export async function assertOwned(companyId: string, refs: OwnedRefs): Promise<void> {
    for (const [key, id] of Object.entries(refs) as Array<[keyof typeof LOOKUPS, string | null | undefined]>) {
        if (id === undefined || id === null) continue;
        const { label, find } = LOOKUPS[key];
        // Unparsed bodies could otherwise pass a Prisma filter such as { not: '' } as the id.
        if (typeof id !== 'string') throw new AppError(`${label} id is not valid`, StatusCodes.BAD_REQUEST);
        if (!(await find({ id, companyId }))) throw new AppError(`${label} not found`, StatusCodes.NOT_FOUND);
    }
}
