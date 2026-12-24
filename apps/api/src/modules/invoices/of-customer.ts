import type { Prisma } from '@prisma/client';

/** A voided invoice whose job was invoiced again keeps only `voidedJob`, so its refunded payments must be found that way. */
export const invoiceOfCustomer = (customerId: string): Prisma.InvoiceWhereInput => ({
    OR: [{ job: { customerId } }, { voidedJob: { customerId } }],
});

/** Payments on the customer's invoices, plus deposits on their quotes, which may have no invoice yet. */
export const paymentOfCustomer = (
    customerId: string,
    invoice: Prisma.InvoiceWhereInput = invoiceOfCustomer(customerId),
): Prisma.PaymentWhereInput => ({ OR: [{ invoice }, { estimate: { customerId } }] });
