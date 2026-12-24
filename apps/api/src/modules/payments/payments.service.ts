import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import { quoteRef } from '../../utils/doc-numbers';
import { openSecret } from '../../utils/secret-box';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { stripeService, isStripeConfigured } from '../../services/stripe.service';
import { config } from '../../config/env';
import { socketService } from '../../services/socket.service';
import { logger } from '../../utils/logger';
import { normalizeCompanySettings, type CompanySettings } from '../company/company-settings';
import { resyncDraftInTx, snapshotLineIds } from '../invoices/invoices.service';
import { BalanceConflictError, fromCents, invoiceMoney, settledState, toCents, isRetryableMoneyError, documentCredits } from './invoice-money';
import { countUnpricedLines, unpricedMessage } from '../invoices/unpriced-lines';
import { recordDeposit } from '../deposits/deposits.service';
import { getCompanyTimezone } from '../../utils/timezone';
import { resolveReceivedAt } from '../../utils/local-date';

type PaymentMethodName = 'CARD' | 'ACH' | 'CASH' | 'CHECK' | 'EFT' | 'PAYFAST' | 'OTHER';

/** Thrown when a gateway notification refers to a payment that is already recorded. */
export class DuplicatePaymentError extends Error {
    constructor() {
        super('Payment already recorded');
    }
}

export const isUniqueViolation = (e: any) => e?.code === 'P2002';

// PayFast ITN source addresses (www/sandbox/w1w/w2w.payfast.co.za ranges).
const PAYFAST_IP_PREFIXES = ['197.97.145.', '41.74.179.', '102.222.168.', '197.242.148.', '197.242.149.'];
const LOOPBACK_IPS = ['127.0.0.1', '::1'];

export const isPayFastSourceIp = (ip: string | undefined | null) => {
    if (!ip) return false;
    const normalized = ip.replace(/^::ffff:/i, '');
    if (PAYFAST_IP_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
    // Loopback is only trusted for local development / tests, never in production.
    return config.NODE_ENV !== 'production' && LOOPBACK_IPS.includes(normalized);
};

// PayFast's documented encoding: encodeURIComponent with spaces as '+'.
const pfEncode = (value: unknown) => encodeURIComponent(String(value ?? '').trim()).replace(/%20/g, '+');

const md5 = (value: string) => crypto.createHash('md5').update(value).digest('hex');

const safeEqual = (a: string, b: string) => {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
};

/**
 * Outbound PayFast calls, kept on an object so tests can replace them.
 * `validate` performs the server-to-server ITN confirmation and returns
 * PayFast's response body ("VALID" / "INVALID").
 */
export const payFastClient = {
    validate: async (paramString: string, sandbox: boolean): Promise<string> => {
        const host = sandbox ? 'sandbox.payfast.co.za' : 'www.payfast.co.za';
        const res = await fetch(`https://${host}/eng/query/validate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: paramString,
            signal: AbortSignal.timeout(10_000),
        });
        return (await res.text()).trim();
    },
};

const openPayFast = ({ billing: { payFast } }: CompanySettings) => ({
    ...payFast,
    merchantKey: openSecret(payFast.merchantKey),
    passphrase: openSecret(payFast.passphrase),
});

const isPayFastReady = (settings: CompanySettings) => {
    const pf = openPayFast(settings);
    return Boolean(
        settings.billing.paymentMethods.payFastEnabled && pf.merchantId && pf.merchantKey && pf.passphrase
    );
};

export const assertPayFastReady = (settings: CompanySettings) => {
    const payFast = openPayFast(settings);
    if (!settings.billing.paymentMethods.payFastEnabled) {
        throw new AppError('PayFast is disabled for this company', StatusCodes.BAD_REQUEST);
    }
    // The ITN handler rejects notifications without a passphrase-signed payload,
    // so never send a customer to PayFast if we couldn't accept the result.
    if (!payFast.merchantId || !payFast.merchantKey || !payFast.passphrase) {
        throw new AppError('PayFast merchant details are not configured', StatusCodes.SERVICE_UNAVAILABLE);
    }
    return { ...payFast, merchantId: payFast.merchantId, merchantKey: payFast.merchantKey };
};

export const assertCardEnabled = (settings: CompanySettings) => {
    if (!isStripeConfigured()) {
        throw new AppError('Payments are not configured on this server', StatusCodes.SERVICE_UNAVAILABLE);
    }
    if (!settings.billing.paymentMethods.cardEnabled) {
        throw new AppError('Card payments are disabled for this company', StatusCodes.BAD_REQUEST);
    }
};

export const payFastCheckoutUrl = (
    payFast: ReturnType<typeof assertPayFastReady>,
    checkout: {
        /** The PENDING payment's id, so the ITN resolves exactly this attempt and its expected amount. */
        paymentId: string;
        amount: string;
        customer: { name: string; email: string | null };
        itemName: string;
        subjectId: string;
        returnUrl: string;
        cancelUrl: string;
    },
) => {
    // Field order follows PayFast's documented order; it matters for the signature.
    const fields: [string, string][] = [
        ['merchant_id', payFast.merchantId],
        ['merchant_key', payFast.merchantKey],
        ['return_url', checkout.returnUrl],
        ['cancel_url', checkout.cancelUrl],
        ['notify_url', `${config.API_URL}/public/payments/payfast/notify`],
        ['name_first', checkout.customer.name],
        ['email_address', checkout.customer.email ?? ''],
        ['m_payment_id', checkout.paymentId],
        ['amount', checkout.amount],
        ['item_name', checkout.itemName],
        ['custom_str1', checkout.subjectId],
    ];
    const paramString = fields
        .filter(([, value]) => String(value ?? '').trim() !== '')
        .map(([key, value]) => `${key}=${pfEncode(value)}`)
        .join('&');
    const signature = md5(`${paramString}&passphrase=${pfEncode(payFast.passphrase)}`);
    const base = payFast.sandbox ? 'https://sandbox.payfast.co.za/eng/process' : 'https://www.payfast.co.za/eng/process';
    return `${base}?${paramString}&signature=${signature}`;
};

/** How the customer can pay, whitelisted from settings that also hold gateway secrets. */
export const publicPaymentOptions = (settings: CompanySettings, reference: string) => {
    const methods = settings.billing.paymentMethods;
    const eft = settings.billing.eftDetails;
    return {
        // Stripe is only offered when the server actually has it configured.
        card: Boolean(methods.cardEnabled && isStripeConfigured()),
        payFast: isPayFastReady(settings),
        eft: methods.eftEnabled
            ? {
                  bankName: eft.bankName ?? null,
                  accountName: eft.accountName ?? null,
                  accountNumber: eft.accountNumber ?? null,
                  branchCode: eft.branchCode ?? null,
                  accountType: eft.accountType ?? null,
                  reference,
                  instructions: eft.paymentInstructions || null,
              }
            : null,
    };
};

const eftReference = (
    invoice: { id: string; invoiceNumber: string | null; paymentReference: string | null },
    settings: CompanySettings
) => {
    if (invoice.paymentReference) return invoice.paymentReference;
    if (invoice.invoiceNumber) return invoice.invoiceNumber;
    const short = invoice.id.slice(0, 8).toUpperCase();
    const prefix = settings.billing.eftDetails.referencePrefix;
    return prefix ? `${prefix}-${short}` : short;
};

/** Statuses a customer must never see: not sent yet, or withdrawn. */
export const HIDDEN_FROM_CUSTOMER = ['DRAFT', 'VOID'] as const;

export const isHiddenFromCustomer = (status: string) => (HIDDEN_FROM_CUSTOMER as readonly string[]).includes(status);

/** A public invoice link dies with the invoice or its customer (POPIA): same 404 as an unknown token. */
const isLivePublicInvoice = (
    invoice: { status: string; deletedAt: Date | null; job?: { customer?: { deletedAt: Date | null } | null } | null } | null,
): boolean =>
    Boolean(invoice && !invoice.deletedAt && !invoice.job?.customer?.deletedAt && !isHiddenFromCustomer(invoice.status));

export async function assertPublicInvoiceLink(token: string) {
    const invoice = await prisma.invoice.findUnique({
        where: { publicToken: token },
        select: { status: true, deletedAt: true, job: { select: { customer: { select: { deletedAt: true } } } } },
    });
    if (!isLivePublicInvoice(invoice)) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
}

/**
 * Explicit whitelist of what the customer-facing pay page may see. Company
 * settings hold gateway secrets (PayFast merchant key / passphrase) and
 * internal config, so they must never be returned wholesale.
 */
const toPublicInvoice = (invoice: any) => {
    const settings = normalizeCompanySettings(invoice.company?.settings);
    const property = invoice.job?.property;
    const lines = Array.isArray(invoice.items) ? invoice.items : [];

    return {
        id: invoice.id as string,
        invoiceNumber: (invoice.invoiceNumber ?? null) as string | null,
        heading: settings.billing.invoiceHeading,
        status: invoice.status as string,
        issuedAt: invoice.createdAt ?? null,
        dueDate: invoice.dueDate ?? null,
        paidAt: invoice.paidAt ?? null,
        jobTitle: (invoice.job?.title ?? null) as string | null,
        items: lines.map((line: any) => ({
            name: String(line?.name ?? ''),
            description: line?.description ?? null,
            quantity: Number(line?.quantity ?? 0),
            unitPrice: Number(line?.unitPrice ?? 0),
            total: Number(line?.total ?? 0),
        })),
        subtotal: Number(invoice.subtotal ?? 0),
        discountType: (invoice.discountType ?? null) as 'PERCENT' | 'AMOUNT' | null,
        discountValue: invoice.discountValue == null ? null : Number(invoice.discountValue),
        discountLabel: (invoice.discountLabel ?? null) as string | null,
        discountAmount: Number(invoice.discountAmount ?? 0),
        tax: Number(invoice.tax ?? 0),
        total: Number(invoice.total ?? 0),
        balance: Number(invoice.balance ?? 0),
        taxLabel: (invoice.taxLabel ?? settings.billing.taxLabel) as string,
        taxRate: Number(invoice.taxRate ?? settings.billing.taxRate),
        company: {
            name: (invoice.supplierName || invoice.company?.name || '') as string,
            registrationNumber: (invoice.supplierCompanyRegistration ||
                settings.billing.companyRegistrationNumber ||
                null) as string | null,
            vatNumber: (invoice.taxNumber || settings.billing.taxNumber || null) as string | null,
            phone: settings.contact.phone ?? null,
            email: settings.contact.email ?? null,
            website: settings.contact.website ?? null,
            currency: settings.regional.currency,
            locale: settings.regional.locale,
        },
        customer: { name: (invoice.job?.customer?.name ?? null) as string | null },
        property: property
            ? {
                  addressLine1: property.addressLine1 ?? null,
                  addressLine2: property.addressLine2 ?? null,
                  city: property.city ?? null,
                  state: property.state ?? null,
                  zip: property.zip ?? null,
              }
            : null,
        paymentOptions: publicPaymentOptions(settings, eftReference(invoice, settings)),
        payments: (Array.isArray(invoice.payments) ? invoice.payments : [])
            .filter((p: any) => p.status === 'SUCCEEDED' || p.status === 'REFUNDED')
            .map((p: any) => ({
                amount: Number(p.amount ?? 0),
                method: p.method as string,
                date: p.paidAt ?? null,
                status: p.status as string,
                deposit: Boolean(p.estimateId),
            })),
        refunds: (Array.isArray(invoice.refunds) ? invoice.refunds : []).map((r: any) => ({
            amount: Number(r.amount ?? 0),
            date: r.refundedAt ?? null,
        })),
        ...documentCredits(invoice),
    };
};

export type PublicInvoice = ReturnType<typeof toPublicInvoice>;

const ensureToken = async (invoiceId: string) => {
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
    if (inv.publicToken) return inv.publicToken;
    const token = crypto.randomBytes(24).toString('hex');
    await prisma.invoice.update({ where: { id: invoiceId }, data: { publicToken: token } });
    return token;
};

/**
 * Best-effort receipt to the customer. Imported lazily: notification.service
 * imports this module, so a top-level import would be circular.
 */
async function sendPaymentReceipt(
    invoice: { id: string; companyId: string; jobId: string | null; invoiceNumber: string | null; balance: unknown },
    amount: number,
    paymentId?: string
) {
    if (!invoice.jobId) return;
    try {
        const job = await prisma.job.findFirst({
            where: { id: invoice.jobId, companyId: invoice.companyId },
            select: { customerId: true },
        });
        if (!job?.customerId) return;
        const { notificationService } = await import('../../services/notifications/notification.service');
        await notificationService.notifyCustomer(job.customerId, invoice.companyId, 'PAYMENT_RECEIPT', {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            amount,
            balance: Number(invoice.balance),
        });
    } catch (err) {
        logger.warn({ invoiceId: invoice.id, paymentId, err: (err as Error).message }, 'Payment receipt not sent');
    }
}

export const paymentsService = {
    /**
     * Get an invoice via its public token (no auth) — used by customer-facing pay page.
     */
    getPublicInvoice: async (token: string): Promise<PublicInvoice> => {
        const invoice = await prisma.invoice.findUnique({
            where: { publicToken: token },
            include: {
                // settings are read server-side only; toPublicInvoice whitelists the output.
                company: { select: { id: true, name: true, settings: true } },
                job: {
                    select: {
                        title: true,
                        customer: { select: { name: true, deletedAt: true } },
                        property: true,
                    },
                },
                payments: { orderBy: { paidAt: 'desc' } },
                refunds: { orderBy: { refundedAt: 'desc' }, select: { amount: true, refundedAt: true } },
                creditNotes: { select: { total: true, status: true } },
            },
        });
        if (!invoice || !isLivePublicInvoice(invoice)) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        return toPublicInvoice(invoice);
    },

    getPayLinkForInvoice: async (invoiceId: string, companyId: string) => {
        const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, companyId } });
        if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        if (isHiddenFromCustomer(invoice.status)) {
            throw new AppError(
                invoice.status === 'VOID'
                    ? 'This invoice is void, so it has no pay link'
                    : 'Send this invoice first, then share its pay link',
                StatusCodes.CONFLICT,
            );
        }
        const token = await ensureToken(invoice.id);
        return `${config.WEB_URL}/pay/${token}`;
    },

    createCheckoutSession: async (token: string) => {
        if (!isStripeConfigured()) {
            throw new AppError('Payments are not configured on this server', StatusCodes.SERVICE_UNAVAILABLE);
        }
        const invoice = await prisma.invoice.findUnique({
            where: { publicToken: token },
            include: { job: { include: { customer: true } }, company: true },
        });
        if (!invoice?.job || !isLivePublicInvoice(invoice)) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        if (invoice.status === 'PAID') {
            throw new AppError('Invoice already paid', StatusCodes.BAD_REQUEST);
        }
        const settings = normalizeCompanySettings(invoice.company.settings);
        assertCardEnabled(settings);

        const session = await stripeService.createCheckout({
            metadata: { invoiceId: invoice.id },
            amount: Number(invoice.balance),
            currency: settings.regional.currency,
            description: `Invoice for ${invoice.job.customer.name}`,
            customerEmail: invoice.job.customer.email ?? undefined,
            successUrl: `${config.WEB_URL}/pay/${token}?status=success`,
            cancelUrl: `${config.WEB_URL}/pay/${token}?status=cancel`,
        });

        await prisma.invoice.update({
            where: { id: invoice.id },
            data: { stripeCheckoutSessionId: session.id },
        });

        return { url: session.url, id: session.id };
    },

    createPayFastCheckout: async (token: string) => {
        const invoice = await prisma.invoice.findUnique({
            where: { publicToken: token },
            include: { job: { include: { customer: true } }, company: true },
        });
        if (!invoice?.job || !isLivePublicInvoice(invoice)) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        if (invoice.status === 'PAID') {
            throw new AppError('Invoice already paid', StatusCodes.BAD_REQUEST);
        }

        const settings = normalizeCompanySettings(invoice.company.settings);
        const payFast = assertPayFastReady(settings);
        if (!(toCents(invoice.balance) > 0)) {
            throw new AppError('Nothing is owing on this invoice', StatusCodes.BAD_REQUEST);
        }

        const amount = fromCents(toCents(invoice.balance)).toFixed(2);

        const pending = await prisma.payment.create({
            data: {
                companyId: invoice.companyId,
                invoiceId: invoice.id,
                amount,
                method: 'PAYFAST',
                status: 'PENDING',
                metadata: { token, amount } as any,
            },
        });

        const url = payFastCheckoutUrl(payFast, {
            paymentId: pending.id,
            amount,
            customer: invoice.job.customer,
            itemName: invoice.invoiceNumber ?? `Invoice ${invoice.id.slice(0, 8)}`,
            subjectId: invoice.id,
            returnUrl: `${config.WEB_URL}/pay/${token}?status=success&method=payfast`,
            cancelUrl: `${config.WEB_URL}/pay/${token}?status=cancel&method=payfast`,
        });
        return { url, id: invoice.id };
    },

    /**
     * Stripe webhook entry point. The raw body is required.
     */
    handleStripeWebhook: async (rawBody: Buffer, signature: string) => {
        const event = stripeService.constructWebhookEvent(rawBody, signature);
        logger.info({ type: event.type, id: event.id }, 'Stripe webhook received');

        switch (event.type) {
            case 'checkout.session.completed': {
                const session = event.data.object as any;
                const invoiceId = session.metadata?.invoiceId as string | undefined;
                const depositEstimateId = session.metadata?.depositEstimateId as string | undefined;
                const depositCompanyId = session.metadata?.companyId as string | undefined;
                if (!invoiceId && !(depositEstimateId && depositCompanyId)) break;
                // Async methods complete the session before funds clear.
                if (session.payment_status && session.payment_status !== 'paid') break;
                if (!(Number(session.amount_total) > 0)) break;
                const paymentIntentId = (session.payment_intent as string | null) ?? (session.id as string);
                // Stripe retries webhooks: a replay must be acknowledged, not recorded twice.
                const existing = await prisma.payment.findFirst({
                    where: { stripePaymentIntentId: paymentIntentId },
                });
                if (existing) {
                    logger.info({ invoiceId, depositEstimateId, paymentIntentId }, 'Stripe webhook: payment already recorded');
                    break;
                }
                const received = { amount: (session.amount_total ?? 0) / 100, paymentIntentId, method: 'CARD' as const };
                try {
                    if (invoiceId) await paymentsService._recordPayment({ invoiceId, ...received });
                    else await recordDeposit({ estimateId: depositEstimateId!, companyId: depositCompanyId!, ...received });
                } catch (e) {
                    if (!(e instanceof DuplicatePaymentError)) throw e;
                }
                break;
            }
            case 'payment_intent.payment_failed': {
                const intent = event.data.object as any;
                if (!intent.metadata?.invoiceId && !intent.metadata?.depositEstimateId) break;
                await prisma.payment.updateMany({
                    where: { stripePaymentIntentId: intent.id },
                    data: {
                        status: 'FAILED',
                        failureReason: intent.last_payment_error?.message ?? 'Unknown',
                    },
                });
                break;
            }
            default:
                logger.debug({ type: event.type }, 'Unhandled Stripe event');
        }
        return { received: true };
    },

    /**
     * Records a successful payment and reduces the invoice balance.
     *
     * Race-safe: the balance write is conditional on the balance we read
     * (optimistic concurrency). A concurrent payment makes it match zero rows,
     * the transaction rolls back and we retry against the fresh balance.
     *
     * The full amount is always recorded on the Payment; the balance is clamped
     * at 0 and any excess is returned as `overpayment` (also kept in the
     * payment's metadata) so the office can refund or credit it.
     *
     * With `pendingPaymentId` the existing PENDING row is promoted instead of a
     * new row created; if it is no longer PENDING a DuplicatePaymentError is thrown.
     */
    _recordPayment: async (params: {
        invoiceId: string;
        /** 'BALANCE' records whatever is owed at the moment the payment is written. */
        amount: number | 'BALANCE';
        paymentIntentId: string | null;
        method: PaymentMethodName;
        pendingPaymentId?: string;
        metadata?: Record<string, unknown>;
        /** When the money was received; now when not given. */
        paidAt?: Date;
        /** Refuse an amount above the balance instead of recording an overpayment. */
        rejectOverpayment?: boolean;
        /** Let an unsent DRAFT take the payment. It stays a DRAFT, even paid in full, until it is sent. */
        allowDraft?: boolean;
        /** With allowDraft: rebuild the DRAFT from its job first, so items added since are paid too. */
        resyncDraftBy?: string;
    }) => {
        const fixedCents = params.amount === 'BALANCE' ? null : toCents(params.amount);
        if (fixedCents !== null && !(fixedCents > 0)) {
            throw new AppError('Amount must be positive', StatusCodes.BAD_REQUEST);
        }

        const paidAt = params.paidAt ?? new Date();
        const MAX_ATTEMPTS = 5;
        let result!: { payment: any; invoice: any; overpayment: number; amount: number };
        for (let attempt = 1; ; attempt++) {
            try {
                result = await prisma.$transaction(async (tx) => {
                    const found = await tx.invoice.findUnique({ where: { id: params.invoiceId } });
                    if (!found) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
                    let invoice = found;

                    // A VOID invoice must never resurrect as PAID, and a DRAFT has
                    // not been issued yet — neither may take a payment. 409 so the
                    // office sees a clear conflict (matches the bulk-EFT guard).
                    if (invoice.status === 'VOID' || (invoice.status === 'DRAFT' && !params.allowDraft)) {
                        throw new AppError(
                            invoice.status === 'VOID'
                                ? 'This invoice is void and cannot take a payment'
                                : 'This invoice has not been sent yet and cannot take a payment',
                            StatusCodes.CONFLICT,
                        );
                    }

                    if (invoice.status === 'DRAFT' && params.resyncDraftBy) {
                        const fresh = await resyncDraftInTx(tx, invoice, params.resyncDraftBy, { forPayment: true });
                        if (!fresh) throw new BalanceConflictError();
                        const unpriced = fresh.jobId ? await countUnpricedLines(fresh.companyId, fresh.jobId, snapshotLineIds(fresh.items)) : 0;
                        if (unpriced > 0) {
                            throw new AppError(`${unpricedMessage(unpriced)} before a payment can be recorded — ask the office`, StatusCodes.CONFLICT);
                        }
                        invoice = fresh;
                    }

                    // Checked against the balance read here, so two concurrent full
                    // payments cannot both pass: the loser retries and sees it paid.
                    const balanceCents = Math.max(0, toCents(invoice.balance));
                    if ((fixedCents === null || params.rejectOverpayment) && balanceCents <= 0) {
                        throw new AppError('This invoice is already paid', StatusCodes.CONFLICT);
                    }
                    const amountCents = fixedCents ?? balanceCents;
                    if (params.rejectOverpayment && amountCents > balanceCents) {
                        throw new AppError('That amount can\'t be recorded — ask the office', StatusCodes.BAD_REQUEST);
                    }
                    const newBalanceCents = Math.max(0, balanceCents - amountCents);
                    const overpaymentCents = Math.max(0, amountCents - balanceCents);
                    const fullyPaid = newBalanceCents === 0;

                    const metadata: Record<string, unknown> = { ...(params.metadata ?? {}) };
                    if (overpaymentCents > 0) metadata.overpayment = fromCents(overpaymentCents);
                    const paymentData = {
                        amount: fromCents(amountCents),
                        status: 'SUCCEEDED' as const,
                        paidAt,
                        stripePaymentIntentId: params.paymentIntentId,
                    };

                    let payment: any;
                    if (params.pendingPaymentId) {
                        const pending = await tx.payment.findFirst({
                            where: { id: params.pendingPaymentId, invoiceId: invoice.id },
                        });
                        const promoted = await tx.payment.updateMany({
                            where: { id: params.pendingPaymentId, invoiceId: invoice.id, status: 'PENDING' },
                            data: {
                                ...paymentData,
                                metadata: { ...((pending?.metadata as any) ?? {}), ...metadata } as any,
                            },
                        });
                        if (promoted.count === 0) throw new DuplicatePaymentError();
                        payment = await tx.payment.findFirst({ where: { id: params.pendingPaymentId } });
                    } else {
                        payment = await tx.payment.create({
                            data: {
                                companyId: invoice.companyId,
                                invoiceId: invoice.id,
                                method: params.method,
                                ...paymentData,
                                metadata: Object.keys(metadata).length ? (metadata as any) : undefined,
                            },
                        });
                    }

                    // Conditional on the balance we read — never overwrite a concurrent write.
                    const written = await tx.invoice.updateMany({
                        where: { id: invoice.id, balance: invoice.balance },
                        data: {
                            balance: fromCents(newBalanceCents),
                            // An unsent invoice stays a draft: the customer still has to get it, and is not chased before that.
                            status: invoice.status === 'DRAFT' ? 'DRAFT' : fullyPaid ? 'PAID' : 'PARTIAL',
                            paidAt: fullyPaid ? invoice.paidAt ?? paidAt : invoice.paidAt,
                            stripePaymentId: params.paymentIntentId ?? invoice.stripePaymentId,
                        },
                    });
                    if (written.count === 0) throw new BalanceConflictError();

                    const updated = await tx.invoice.findUnique({ where: { id: invoice.id } });
                    return {
                        payment,
                        invoice: updated!,
                        overpayment: fromCents(overpaymentCents),
                        amount: fromCents(amountCents),
                    };
                });
                break;
            } catch (e) {
                if (e instanceof BalanceConflictError && attempt < MAX_ATTEMPTS) continue;
                if (e instanceof BalanceConflictError) {
                    throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
                }
                // A concurrent duplicate gateway notification lost the unique race.
                if (isUniqueViolation(e) && params.paymentIntentId) throw new DuplicatePaymentError();
                throw e;
            }
        }

        if (result.overpayment > 0) {
            logger.warn(
                { invoiceId: result.invoice.id, paymentId: result.payment?.id, overpayment: result.overpayment },
                'Payment exceeds invoice balance; excess recorded as overpayment'
            );
        }

        socketService.emitToCompany(result.invoice.companyId, 'invoice:paid', {
            invoiceId: result.invoice.id,
            balance: result.invoice.balance,
            status: result.invoice.status,
            overpayment: result.overpayment,
        });

        // A bulk statement import records many lines at once and would spam receipts.
        if (params.metadata?.source !== 'bulk-eft') {
            void sendPaymentReceipt(result.invoice, result.amount, result.payment?.id);
        }

        return result;
    },

    /**
     * Manual payment (cash / check / external) entered by office staff.
     */
    recordManualPayment: async (params: {
        invoiceId: string;
        companyId: string;
        amount: number;
        method: 'CASH' | 'CHECK' | 'EFT' | 'OTHER';
        reference?: string;
        note?: string;
        /** "Date received" from the office form: yyyy-mm-dd or a full ISO datetime. */
        paidAt?: string;
    }) => {
        const invoice = await prisma.invoice.findFirst({
            where: { id: params.invoiceId, companyId: params.companyId },
        });
        if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        const metadata = {
            ...(params.reference ? { reference: params.reference } : {}),
            ...(params.note ? { note: params.note } : {}),
            ...(params.paidAt ? { paidAt: params.paidAt } : {}),
        };
        return paymentsService._recordPayment({
            invoiceId: invoice.id,
            amount: params.amount,
            paymentIntentId: null,
            method: params.method,
            paidAt: resolveReceivedAt(params.paidAt, await getCompanyTimezone(params.companyId)),
            metadata: Object.keys(metadata).length ? metadata : undefined,
        });
    },

    recordEftPayment: async (params: {
        invoiceId: string;
        companyId: string;
        amount: number;
        reference?: string;
        note?: string;
    }) => {
        const invoice = await prisma.invoice.findFirst({
            where: { id: params.invoiceId, companyId: params.companyId },
        });
        if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        return paymentsService._recordPayment({
            invoiceId: invoice.id,
            amount: params.amount,
            paymentIntentId: null,
            method: 'EFT',
            metadata: {
                ...(params.reference ? { reference: params.reference } : {}),
                ...(params.note ? { note: params.note } : {}),
            },
        });
    },

    /**
     * Reverse a recorded payment (mis-keyed / wrong invoice). The payment is
     * marked REFUNDED (the schema has no REVERSED value) and the invoice balance
     * and status are recomputed from the remaining payments, refunds and applied credits
     * inside a transaction, using the same optimistic-concurrency guard as
     * _recordPayment. The reason + actor are kept in Payment.metadata and an
     * AuditLog row is written. Once reversed, no payment remains, so the invoice
     * can be voided. A second reverse of the same payment is a 409.
     */
    reversePayment: async (params: {
        paymentId: string;
        companyId: string;
        reason: string;
        actor: { userId: string; role?: string };
    }) => {
        const MAX_ATTEMPTS = 5;
        let result!: { payment: any; invoice: any };
        for (let attempt = 1; ; attempt++) {
            try {
                result = await prisma.$transaction<typeof result>(async (tx) => {
                    const payment = await tx.payment.findFirst({
                        where: { id: params.paymentId, companyId: params.companyId },
                    });
                    if (!payment) throw new AppError('Payment not found', StatusCodes.NOT_FOUND);
                    if (payment.status === 'REFUNDED') {
                        throw new AppError('Payment is already reversed', StatusCodes.CONFLICT);
                    }
                    if (payment.status !== 'SUCCEEDED') {
                        throw new AppError('Only a completed payment can be reversed', StatusCodes.BAD_REQUEST);
                    }

                    const refunded = await tx.refund.findFirst({ where: { paymentId: payment.id } });
                    if (refunded) {
                        throw new AppError('Part of this payment was refunded, so it can\'t be reversed', StatusCodes.CONFLICT);
                    }

                    const metadata = {
                        ...((payment.metadata as any) ?? {}),
                        reversal: {
                            reason: params.reason,
                            reversedBy: params.actor.userId,
                            reversedAt: new Date().toISOString(),
                        },
                    };
                    const audit = (outcome: Prisma.InputJsonObject) => tx.auditLog.create({
                        data: {
                            companyId: params.companyId,
                            userId: params.actor.userId,
                            action: 'PAYMENT_REVERSED',
                            entityId: payment.id,
                            entityType: 'PAYMENT',
                            metadata: { amount: Number(payment.amount), method: payment.method, reason: params.reason, ...outcome },
                        },
                    });

                    if (!payment.invoiceId) {
                        // A deposit still held on its quote. Conditional, because the job may be invoiced right now.
                        const reversed = await tx.payment.updateMany({
                            where: { id: payment.id, invoiceId: null, status: 'SUCCEEDED' },
                            data: { status: 'REFUNDED', metadata },
                        });
                        if (reversed.count === 0) throw new BalanceConflictError();
                        await audit({ estimateId: payment.estimateId });
                        return { payment: (await tx.payment.findFirst({ where: { id: payment.id } }))!, invoice: null };
                    }

                    const invoice = await tx.invoice.findUnique({ where: { id: payment.invoiceId } });
                    if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);

                    // Everything still standing on the invoice once this payment is gone.
                    const remaining = await invoiceMoney(tx, invoice, { excludePaymentId: payment.id });
                    if (remaining.netPaidCents < 0) {
                        throw new AppError(
                            'Money from this invoice was already refunded, so this payment can\'t be reversed',
                            StatusCodes.CONFLICT,
                        );
                    }
                    const next = settledState(remaining, invoice);

                    // Conditional on the balance we read — never clobber a concurrent write.
                    const written = await tx.invoice.updateMany({
                        where: { id: invoice.id, balance: invoice.balance },
                        data: {
                            balance: next.balance,
                            status: next.status,
                            paidAt: next.paidAt,
                        },
                    });
                    if (written.count === 0) throw new BalanceConflictError();

                    const reversedPayment = await tx.payment.update({
                        where: { id: payment.id },
                        data: { status: 'REFUNDED', metadata },
                    });
                    await audit({ invoiceId: invoice.id, newStatus: next.status, newBalance: next.balance });

                    const updated = await tx.invoice.findUnique({ where: { id: invoice.id } });
                    return { payment: reversedPayment, invoice: updated! };
                    // A refund out of an overpayment leaves the balance as it was, so the balance check can't see it.
                }, { isolationLevel: 'Serializable' });
                break;
            } catch (e) {
                if (isRetryableMoneyError(e) && attempt < MAX_ATTEMPTS) continue;
                if (isRetryableMoneyError(e)) {
                    throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
                }
                throw e;
            }
        }

        if (!result.invoice) {
            socketService.emitToCompany(params.companyId, 'estimate:deposit', { estimateId: result.payment.estimateId });
            return result;
        }
        socketService.emitToCompany(result.invoice.companyId, 'invoice:paid', {
            invoiceId: result.invoice.id,
            balance: result.invoice.balance,
            status: result.invoice.status,
            overpayment: 0,
        });

        return result;
    },

    /**
     * Bulk EFT reconciliation — dry run. Given parsed bank-statement lines
     * (date, amount, reference), match each against the company's OPEN invoices
     * by reference text and/or exact outstanding-balance amount. Nothing is
     * written; the caller reviews/adjusts before confirming via bulkRecordEft.
     *
     * A line is:
     *   - matched   → exactly one confident candidate (reference beats amount).
     *   - ambiguous → more than one candidate; user picks.
     *   - unmatched → no candidate at all.
     */
    bulkMatchEft: async (
        companyId: string,
        lines: { date?: string; amount: number; reference?: string }[]
    ) => {
        const openInvoices = await prisma.invoice.findMany({
            where: {
                companyId,
                deletedAt: null,
                status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] },
                balance: { gt: 0 },
            },
            include: { job: { include: { customer: { select: { name: true } } } } },
        });

        const norm = (s?: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        // The portal tells customers to pay a deposit with their quote number as the reference.
        const quoteNumberIn = (reference?: string) => Number(/Q(\d{5,9})/.exec(norm(reference))?.[1] ?? 0);
        const depositQuotes = await prisma.estimate.findMany({
            where: { companyId, depositRequired: true, number: { in: lines.map((l) => quoteNumberIn(l.reference)).filter(Boolean) } },
            select: { id: true, number: true },
        });

        const view = (inv: (typeof openInvoices)[number]) => ({
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            paymentReference: inv.paymentReference,
            customerName: inv.job?.customer?.name ?? null,
            balance: Number(inv.balance),
            status: inv.status,
        });

        const matched: any[] = [];
        const ambiguous: any[] = [];
        const unmatched: any[] = [];

        lines.forEach((line, index) => {
            const refNorm = norm(line.reference);
            const amount = Number(line.amount);

            // Reference match: an invoice number / payment reference appears in the
            // (normalized) statement narrative. Guard against trivial short tokens.
            const refCandidates = refNorm
                ? openInvoices.filter((inv) => {
                      const num = norm(inv.invoiceNumber);
                      const ref = norm(inv.paymentReference);
                      return (
                          (num.length >= 3 && refNorm.includes(num)) ||
                          (ref.length >= 3 && refNorm.includes(ref))
                      );
                  })
                : [];

            const depositQuote = depositQuotes.find((q) => q.number === quoteNumberIn(line.reference));
            const amountCandidates = openInvoices.filter(
                (inv) => Math.abs(Number(inv.balance) - amount) < 0.005
            );

            if (refCandidates.length === 1) {
                const inv = refCandidates[0];
                matched.push({
                    index,
                    line,
                    invoice: view(inv),
                    confidence: 'reference',
                    amountMismatch: Math.abs(Number(inv.balance) - amount) >= 0.005,
                });
            } else if (refCandidates.length > 1) {
                ambiguous.push({ index, line, reason: 'reference', candidates: refCandidates.map(view) });
            } else if (depositQuote) {
                unmatched.push({ index, line, depositQuote: { id: depositQuote.id, number: quoteRef(depositQuote) } });
            } else if (amountCandidates.length === 1) {
                matched.push({
                    index,
                    line,
                    invoice: view(amountCandidates[0]),
                    confidence: 'amount',
                    amountMismatch: false,
                });
            } else if (amountCandidates.length > 1) {
                ambiguous.push({ index, line, reason: 'amount', candidates: amountCandidates.map(view) });
            } else {
                unmatched.push({ index, line });
            }
        });

        return {
            matched,
            ambiguous,
            unmatched,
            openInvoiceCount: openInvoices.length,
        };
    },

    /**
     * Bulk EFT reconciliation — apply confirmed matches. Each match records an
     * EFT payment against its invoice (reusing the single-payment path, so
     * balance / PAID|PARTIAL transitions and socket emits are identical).
     * Failures are isolated per-match so one bad row never aborts the batch.
     */
    bulkRecordEft: async (
        companyId: string,
        matches: { invoiceId: string; amount: number; reference?: string; date?: string }[]
    ) => {
        const tz = await getCompanyTimezone(companyId);
        const results: {
            invoiceId: string;
            ok: boolean;
            status?: string;
            amount?: number;
            error?: string;
        }[] = [];

        for (const m of matches) {
            try {
                const invoice = await prisma.invoice.findFirst({
                    where: { id: m.invoiceId, companyId, deletedAt: null },
                });
                if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
                if (invoice.status === 'PAID') throw new AppError('Invoice already paid', StatusCodes.BAD_REQUEST);
                if (invoice.status === 'VOID') throw new AppError('Invoice is void', StatusCodes.BAD_REQUEST);
                if (!(m.amount > 0)) throw new AppError('Amount must be positive', StatusCodes.BAD_REQUEST);

                const { invoice: updated } = await paymentsService._recordPayment({
                    invoiceId: invoice.id,
                    amount: m.amount,
                    paymentIntentId: null,
                    method: 'EFT',
                    paidAt: resolveReceivedAt(m.date, tz),
                    metadata: m.reference ? { reference: m.reference, source: 'bulk-eft' } : { source: 'bulk-eft' },
                });
                results.push({ invoiceId: m.invoiceId, ok: true, status: updated.status, amount: m.amount });
            } catch (e: any) {
                results.push({ invoiceId: m.invoiceId, ok: false, error: e?.message ?? 'Failed to record payment' });
            }
        }

        const recorded = results.filter((r) => r.ok).length;
        return { results, recorded, failed: results.length - recorded };
    },

    /**
     * PayFast ITN (instant transaction notification). Follows PayFast's four
     * security checks — source IP, signature (passphrase required), amount and
     * server-to-server validation — before anything is recorded.
     *
     * `received: false` → 400 (PayFast retries); duplicates of an already
     * recorded payment are acknowledged (`received: true`) without re-recording.
     */
    handlePayFastITN: async (
        rawBody: Record<string, unknown>,
        sourceIp?: string
    ): Promise<{ received: boolean; duplicate?: boolean }> => {
        const reject = (reason: string, ctx: Record<string, unknown> = {}) => {
            logger.warn({ ...ctx, sourceIp }, `PayFast ITN rejected: ${reason}`);
            return { received: false };
        };

        if (!isPayFastSourceIp(sourceIp)) return reject('untrusted source IP');

        const body: Record<string, string> = {};
        for (const [key, value] of Object.entries(rawBody ?? {})) {
            if (typeof value === 'string') body[key] = value;
        }
        if (!body.signature) return reject('missing signature');
        const mPaymentId = body.m_payment_id;
        if (!mPaymentId) return reject('missing m_payment_id');

        // New checkouts send the PENDING payment's id; older ones sent the invoice id.
        const pending = await prisma.payment.findFirst({ where: { id: mPaymentId, method: 'PAYFAST' } });
        const depositEstimateId = pending?.estimateId ?? null;
        const invoiceId = depositEstimateId ? null : pending?.invoiceId ?? mPaymentId;

        const invoice = invoiceId
            ? await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { company: true } })
            : null;
        const company = depositEstimateId
            ? await prisma.company.findUnique({ where: { id: pending!.companyId } })
            : invoice?.company;
        if (!company) return reject('invoice not found', { mPaymentId });

        const settings = normalizeCompanySettings(company.settings);
        const payFast = openPayFast(settings);
        if (!payFast.passphrase) {
            return reject('company has no PayFast passphrase configured', { invoiceId });
        }
        if (payFast.merchantId && body.merchant_id !== payFast.merchantId) {
            return reject('merchant_id mismatch', { invoiceId });
        }

        const paramString = Object.entries(body)
            .filter(([key]) => key !== 'signature')
            .map(([key, val]) => `${key}=${pfEncode(val)}`)
            .join('&');
        const expectedSig = md5(`${paramString}&passphrase=${pfEncode(payFast.passphrase)}`);
        if (!safeEqual(body.signature.toLowerCase(), expectedSig)) {
            return reject('signature mismatch', { invoiceId });
        }

        const paymentStatus = body.payment_status;
        const pfPaymentId = body.pf_payment_id || null;
        logger.info({ invoiceId, paymentStatus, pfPaymentId }, 'PayFast ITN received');

        // Idempotency: PayFast retries until it gets a 200.
        if (pending && pending.status !== 'PENDING') {
            return { received: true, duplicate: true };
        }
        if (pfPaymentId) {
            const existing = await prisma.payment.findFirst({ where: { stripePaymentIntentId: pfPaymentId } });
            if (existing) return { received: true, duplicate: true };
        }

        // Legacy notifications (m_payment_id = invoice id): use the latest pending attempt.
        const attempt =
            pending ??
            (
                await prisma.payment.findMany({
                    where: { invoiceId: invoice!.id, method: 'PAYFAST', status: 'PENDING' },
                    orderBy: { createdAt: 'desc' },
                    take: 1,
                })
            )[0] ??
            null;

        if (paymentStatus === 'COMPLETE') {
            const expectedCents = toCents(attempt ? attempt.amount : invoice!.balance);
            const grossCents = toCents(body.amount_gross);
            if (!body.amount_gross || grossCents !== expectedCents) {
                return reject('amount mismatch', {
                    invoiceId,
                    amountGross: body.amount_gross,
                    expected: fromCents(expectedCents),
                });
            }
        }

        let validation: string;
        try {
            validation = await payFastClient.validate(paramString, payFast.sandbox);
        } catch (err: any) {
            return reject('validation request failed', { invoiceId, err: err?.message });
        }
        if (validation !== 'VALID') return reject('PayFast validation returned INVALID', { invoiceId, validation });

        if (paymentStatus === 'COMPLETE') {
            try {
                const received = {
                    amount: fromCents(toCents(body.amount_gross)),
                    paymentIntentId: pfPaymentId,
                    method: 'PAYFAST' as const,
                    pendingPaymentId: attempt?.id,
                    metadata: {
                        pfPaymentId,
                        amountFee: body.amount_fee ?? null,
                        amountNet: body.amount_net ?? null,
                    },
                };
                if (depositEstimateId) {
                    await recordDeposit({ estimateId: depositEstimateId, companyId: company.id, ...received });
                } else {
                    await paymentsService._recordPayment({ invoiceId: invoice!.id, ...received });
                }
            } catch (e) {
                if (e instanceof DuplicatePaymentError) return { received: true, duplicate: true };
                throw e;
            }
        } else if (paymentStatus === 'CANCELLED') {
            await prisma.payment.updateMany({
                where: attempt
                    ? { id: attempt.id, status: 'PENDING' }
                    : { invoiceId: invoice!.id, method: 'PAYFAST', status: 'PENDING' },
                data: { status: 'FAILED', failureReason: 'Cancelled by user' },
            });
        }

        return { received: true };
    },
};
