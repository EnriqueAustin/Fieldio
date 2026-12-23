import type { Prisma } from '@prisma/client';

/** A voided invoice whose job was invoiced again keeps only `voidedJob`, so its refunded payments must be found that way. */
export const invoiceOfCustomer = (customerId: string): Prisma.InvoiceWhereInput => ({
    OR: [{ job: { customerId } }, { voidedJob: { customerId } }],
});
