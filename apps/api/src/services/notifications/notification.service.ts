import { prisma } from '@fieldio/database';
import { canReceiveSms } from '../../utils/phone';
import { hideAmounts } from '../../utils/hide-amounts';
import { socketService } from '../socket.service';
import { emailService, type EmailAttachment } from './email.service';
import { smsService } from './sms.service';
import { whatsappService } from './whatsapp.service';
import { paymentsService } from '../../modules/payments/payments.service';
import { pushService } from '../../modules/push/push.service';
import { normalizeCompanySettings } from '../../modules/company/company-settings';
import {
    isDefaultNotificationTemplate,
    renderNotificationTemplate,
    type NotificationEvent,
    type NotificationSettings,
    type NotificationTemplate,
} from '../../modules/notifications/notification-templates';
import { logger } from '../../utils/logger';
import { quoteRef } from '../../utils/doc-numbers';

type InternalType = 'JOB_ASSIGNED' | 'MENTION' | 'ALERT' | 'SYSTEM';
type CustomerType =
    | 'JOB_EN_ROUTE'
    | 'JOB_STARTED'
    | 'JOB_COMPLETED'
    | 'INVOICE_SENT'
    | 'INVOICE_REMINDER'
    | 'PAYMENT_RECEIPT'
    | 'DEPOSIT_RECEIPT'
    | 'APPOINTMENT_REMINDER'
    | 'ESTIMATE_SENT'
    | 'ESTIMATE_APPROVED'
    | 'REVIEW_REQUEST'
    | 'JOB_CANCELED'
    | 'JOB_RESCHEDULED';

export type DeliveryChannel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type CustomerDelivery = {
    channels: DeliveryChannel[];
    skipped?: 'not_found' | 'disabled' | 'no_contact' | 'opted_out' | 'failed';
};

/** "R 10 453,50" for ZAR; other currencies get their own en-ZA rendering. */
export const moneyFormatter = (currency: string) => {
    const fmt = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: currency || 'ZAR' });
    return (n: unknown) => fmt.format(Number(n ?? 0)).replace(/[\u00a0\u202f]/g, ' ');
};

const DAY_MS = 86_400_000;
export const describeDue = (dueDate: Date | string | null | undefined, formatDate: (d: Date | string) => string) => {
    if (!dueDate) return 'now due';
    const days = Math.floor((Date.now() - new Date(dueDate).getTime()) / DAY_MS);
    if (days <= 0) return `due on ${formatDate(dueDate)}`;
    return `${days} day${days === 1 ? '' : 's'} overdue since ${formatDate(dueDate)}`;
};

// Customer message type -> the template event that governs it. Types without an
// entry (JOB_STARTED, plain reminders, receipts) are only subject to the master gate;
// REVIEW_REQUEST and INVOICE_REMINDER (sent on an explicit office action) are not gated.
const EVENT_FOR_TYPE: Partial<Record<CustomerType, NotificationEvent>> = {
    JOB_EN_ROUTE: 'TECH_EN_ROUTE',
    JOB_COMPLETED: 'JOB_COMPLETED',
    INVOICE_SENT: 'INVOICE_SENT',
    ESTIMATE_SENT: 'QUOTE_SENT',
};
const MASTER_GATED_TYPES: CustomerType[] = [
    'JOB_STARTED',
    'APPOINTMENT_REMINDER',
    'JOB_CANCELED',
    'JOB_RESCHEDULED',
    'PAYMENT_RECEIPT',
    'DEPOSIT_RECEIPT',
    'ESTIMATE_APPROVED',
];

type GateResult =
    | { send: false }
    | { send: true; event?: NotificationEvent; template?: NotificationTemplate; customized: boolean };

/**
 * Decide whether a customer message goes out. The master gate and the per-event
 * flag both default to ON (see notification-templates.ts), so an untouched
 * company keeps receiving the built-in lifecycle messages. A template the
 * company edited ("customized") has its text/channel used instead.
 *
 * APPOINTMENT_REMINDER is shared by the booking confirmation and the 24h/1h
 * reminders; a caller marks the confirmation with `payload.event = 'JOB_BOOKED'`.
 */
export const resolveCustomerNotification = (
    notifications: NotificationSettings,
    type: CustomerType,
    payload: { event?: string } = {}
): GateResult => {
    const event: NotificationEvent | undefined =
        type === 'APPOINTMENT_REMINDER' && payload.event === 'JOB_BOOKED'
            ? 'JOB_BOOKED'
            : EVENT_FOR_TYPE[type];

    if (!event && !MASTER_GATED_TYPES.includes(type)) return { send: true, customized: false };
    if (!notifications.enabled) return { send: false };
    if (!event) return { send: true, customized: false };

    const template = notifications.templates?.[event];
    if (!template) return { send: true, event, customized: false };
    if (!template.enabled) return { send: false };
    return { send: true, event, template, customized: !isDefaultNotificationTemplate(event, template) };
};

const buildTemplateVars = (
    event: NotificationEvent,
    ctx: {
        customerName: string;
        companyName: string;
        payload: any;
        payUrl: string;
        dueDate: string;
        formatMoney: (n: unknown) => string;
    }
): Record<string, string | number> => {
    const { payload } = ctx;
    const base = { customerName: ctx.customerName, companyName: ctx.companyName };
    switch (event) {
        case 'JOB_BOOKED':
            return {
                ...base,
                // `when` is the already-formatted date and time of the visit.
                jobDate: payload.when ?? '',
            };
        case 'TECH_EN_ROUTE':
            return {
                ...base,
                technicianName: payload.techName ?? 'Your technician',
                trackingUrl: payload.trackingUrl ?? '',
                // e.g. "15 min"; blank without a fresh GPS fix.
                eta: typeof payload.eta === 'string' ? payload.eta : '',
            };
        case 'JOB_COMPLETED':
            return {
                ...base,
                technicianName: payload.techName ?? 'Our technician',
                reference: payload.reference ?? payload.jobTitle ?? '',
            };
        case 'INVOICE_SENT':
            return {
                ...base,
                invoiceNumber: payload.invoiceNumber ?? String(payload.invoiceId ?? '').slice(0, 8),
                amountDue: ctx.formatMoney(payload.total),
                dueDate: ctx.dueDate,
                payUrl: ctx.payUrl,
            };
        case 'QUOTE_SENT':
            return {
                ...base,
                quoteNumber: payload.quoteNumber ?? String(payload.estimateId ?? '').slice(0, 8),
                quoteTotal: ctx.formatMoney(payload.total),
                quoteUrl: payload.viewUrl ?? '',
            };
    }
};

/** Send a company-authored message on the channel they chose, with sensible fallbacks. */
const deliverCustom = async (
    customer: { email: string | null; phone: string | null },
    companyId: string,
    companyName: string,
    channel: 'EMAIL' | 'SMS' | 'WHATSAPP',
    subject: string,
    body: string,
    waEnabled: boolean,
    template: string,
    emailAttachments?: () => Promise<EmailAttachment[] | undefined>
): Promise<DeliveryChannel | null> => {
    const viaPhone = async (): Promise<DeliveryChannel | null> => {
        if (!customer.phone) return null;
        // WhatsApp when the company has it live and didn't pick SMS; SMS otherwise.
        if (waEnabled && channel !== 'SMS') {
            const r = await whatsappService.sendUpdate(customer.phone, { companyName, body, companyId, template });
            return r?.ok ? (r.channel ?? 'WHATSAPP') : null;
        }
        const r = await smsService.sendText(customer.phone, body, companyId, template);
        return r?.ok ? 'SMS' : null;
    };
    const viaEmail = async (): Promise<DeliveryChannel | null> => {
        if (!customer.email) return null;
        const r = await emailService.sendRaw(
            customer.email, subject || `Update from ${companyName}`, body, companyId, companyName,
            undefined, await emailAttachments?.()
        );
        return r?.ok ? 'EMAIL' : null;
    };
    if (channel === 'EMAIL') return (await viaEmail()) ?? (await viaPhone());
    return (await viaPhone()) ?? (await viaEmail());
};

const DECLINE_LABELS: Record<string, string> = {
    TOO_EXPENSIVE: 'too expensive',
    CHOSE_SOMEONE_ELSE: 'chose someone else',
    NOT_NEEDED: 'no longer needed',
    TIMING: 'bad timing',
};

/** The email still goes out with its pay link when the PDF can't be made. */
async function invoicePdfAttachment(invoiceId: string, companyId: string): Promise<EmailAttachment[] | undefined> {
    try {
        // Loaded here because the invoice modules import this service.
        const { invoicePdfService } = await import('../../modules/invoices/invoice-pdf.service');
        const { buffer, invoiceNumber } = await invoicePdfService.renderById(invoiceId, companyId);
        return [{ filename: `${invoiceNumber.replace(/[^\w-]+/g, '-')}.pdf`, content: buffer, contentType: 'application/pdf' }];
    } catch (err) {
        logger.warn({ invoiceId, err: (err as Error).message }, 'Invoice PDF not attached');
        return undefined;
    }
}

export const notificationService = {
    /**
     * In-app feed + socket + Web Push to the user's registered phones.
     * `push.jobId` collapses repeat alerts for one job into a single phone
     * notification; `push.url` is the in-app page the alert opens;
     * `push.body` replaces the message on the phone (lock screens must never
     * show money, so callers whose in-app text has amounts pass one without).
     */
    notifyUser: async (
        userId: string,
        companyId: string,
        type: InternalType,
        title: string,
        message: string,
        push: { url?: string; jobId?: string; body?: string } = {}
    ) => {
        const notification = await prisma.notification.create({
            data: { companyId, userId, type, title, message, url: push.url ?? null },
        });
        // Personal feed: only this user's sockets, never the whole company. No amounts,
        // because one of those sockets may be the same person's field view.
        socketService.emitToUser(userId, 'notification:received', { ...notification, message: hideAmounts(message) });
        // Fire-and-forget so a slow push service never delays the office request;
        // sendToUser never throws. Title/message only: no prices in the payload.
        void pushService.sendToUser(userId, companyId, {
            title,
            body: push.body ?? message,
            url: push.url ?? '/home',
            tag: push.jobId ? `job-${push.jobId}` : `notification-${notification.id}`,
        });
        return notification;
    },

    // Fan a quote approve/decline back to the office so staff know it closed.
    // Best-effort: notifies every active back-office user (ADMIN/OFFICE/DISPATCHER/
    // CSR/SALES) via the in-app notification feed (which also pushes over socket).
    /** In-app + socket alert to every active office-side user. */
    notifyStaff: async (companyId: string, title: string, message: string, url?: string) => {
        const staff = await prisma.user.findMany({
            where: {
                companyId,
                status: 'ACTIVE',
                role: { in: ['ADMIN', 'OFFICE', 'DISPATCHER', 'CSR', 'SALES'] },
            },
            select: { id: true },
        });
        await Promise.all(
            staff.map((s) => notificationService.notifyUser(s.id, companyId, 'ALERT', title, message, { url }))
        );
    },

    notifyStaffEstimateDecision: async (
        companyId: string,
        decision: 'APPROVED' | 'DECLINED' | 'CHANGES_REQUESTED',
        payload: { estimateId: string; customerName?: string; total?: number; signerName?: string; declineReason?: string }
    ) => {
        const staff = await prisma.user.findMany({
            where: {
                companyId,
                status: 'ACTIVE',
                role: { in: ['ADMIN', 'OFFICE', 'DISPATCHER', 'CSR', 'SALES'] },
            },
            select: { id: true },
        });
        if (staff.length === 0) return;

        const estimate = await prisma.estimate.findFirst({
            where: { id: payload.estimateId, companyId },
            select: { id: true, number: true },
        });
        const ref = quoteRef(estimate ?? { id: payload.estimateId });
        const who = payload.customerName ?? 'A customer';
        const amount =
            payload.total != null ? ` (${moneyFormatter("ZAR")(payload.total)})` : '';
        const title = { APPROVED: 'Quote approved', DECLINED: 'Quote declined', CHANGES_REQUESTED: 'Quote change requested' }[decision];
        const describe = (withAmount: string) =>
            decision === 'CHANGES_REQUESTED'
                ? `${who} asked for a change to quote ${ref}. Open the quote to read what they want.`
                : decision === 'APPROVED'
                ? `${who} approved quote ${ref}${withAmount}${payload.signerName ? `, signed by ${payload.signerName}` : ''}.`
                : `${who} declined quote ${ref}${withAmount}${payload.declineReason ? ` (${DECLINE_LABELS[payload.declineReason] ?? 'other reason'})` : ''}.`;
        const message = describe(amount);
        // The phone notification can sit on a lock screen: same text, no amount.
        const pushBody = describe('');

        await Promise.all(
            staff.map((s) =>
                notificationService.notifyUser(s.id, companyId, 'ALERT', title, message, { body: pushBody, url: `/estimates/${payload.estimateId}` })
            )
        );
    },

    /**
     * Sends a customer message and reports which channels actually accepted it,
     * so callers can tell the office the truth ("sent by SMS", "not sent").
     */
    notifyCustomer: async (
        customerId: string,
        companyId: string,
        type: CustomerType,
        payload: any = {}
    ): Promise<CustomerDelivery> => {
        const delivered = new Set<DeliveryChannel>();
        const result = (skipped?: CustomerDelivery['skipped']): CustomerDelivery => ({
            channels: [...delivered],
            ...(skipped ? { skipped } : {}),
        });

        const [customerRow, company] = await Promise.all([
            prisma.customer.findFirst({ where: { id: customerId, companyId } }),
            prisma.company.findFirst({ where: { id: companyId } }),
        ]);
        if (!customerRow || !company) return result('not_found');
        // A STOP reply mutes the phone, the portal control mutes email too. Dropping the contact makes every branch below skip it.
        const phoneMuted = !!customerRow.messagingOptOutAt && !!customerRow.phone;
        const emailMuted = !!customerRow.emailOptOutAt && !!customerRow.email;
        const customer = {
            ...customerRow,
            phone: phoneMuted ? null : customerRow.phone,
            email: emailMuted ? null : customerRow.email,
        };
        if (phoneMuted || emailMuted) {
            logger.info({ companyId, type, phoneMuted, emailMuted }, 'Customer opted out of messages; channels skipped');
        }

        // With a usable contact on file, nothing delivered means the provider refused or errored.
        const undeliveredReason = (): CustomerDelivery['skipped'] =>
            customer.email || (customer.phone && canReceiveSms(customer.phone))
                ? 'failed'
                : phoneMuted || emailMuted
                  ? 'opted_out'
                  : 'no_contact';

        const settings = normalizeCompanySettings(company.settings);
        const waEnabled = settings.integrations.whatsapp.enabled && whatsappService.isConfigured();

        const gate = resolveCustomerNotification(settings.notifications, type, payload);
        if (!gate.send) {
            logger.info({ companyId, type }, 'Customer notification disabled in company settings; skipped');
            return result('disabled');
        }

        const formatMoney = moneyFormatter(settings.regional.currency);
        const formatDate = (d: Date | string) =>
            new Intl.DateTimeFormat('en-ZA', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: settings.regional.timezone,
            }).format(new Date(d));

        // WhatsApp when the company has it live; otherwise SMS, unless email already
        // reached them and the message is not worth an SMS on top (smsAlways=false).
        const viaPhone = async (
            sendWa: () => Promise<{ ok: boolean; channel?: 'WHATSAPP' | 'SMS' }>,
            sendSms: () => Promise<{ ok: boolean }>,
            smsAlways = true
        ) => {
            if (!customer.phone) return;
            if (waEnabled) {
                const r = await sendWa();
                if (r?.ok) delivered.add(r.channel ?? 'WHATSAPP');
                return;
            }
            if (!smsAlways && delivered.has('EMAIL')) return;
            const r = await sendSms();
            if (r?.ok) delivered.add('SMS');
        };
        const viaEmail = async (sendEmail: () => Promise<{ ok: boolean }>) => {
            if (!customer.email) return;
            const r = await sendEmail();
            if (r?.ok) delivered.add('EMAIL');
        };

        // A short phone message that reached nobody (landline, no number, provider refusal) goes by email instead.
        const emailIfUnreached = async (subject: string, body: string, template: string) => {
            if (delivered.size > 0 || !customer.email) return;
            const r = await emailService.sendRaw(customer.email, subject, body, companyId, company.name, template);
            if (r?.ok) delivered.add('EMAIL');
        };

        if (type === 'ESTIMATE_SENT' && payload.reminder) {
            const quote = payload.quoteNumber ? `quote ${payload.quoteNumber}` : 'your quote';
            const body =
                `Hi ${customer.name}, a reminder from ${company.name}: ${quote} for ${formatMoney(payload.total)} is still waiting for your answer. ` +
                `View it here: ${payload.viewUrl ?? ''}`;
            await viaEmail(() => emailService.sendRaw(customer.email!, `Reminder: ${quote} from ${company.name}`, body, companyId, company.name, 'quote_reminder'));
            await viaPhone(
                () => whatsappService.sendUpdate(customer.phone!, { companyName: company.name, body, companyId, template: 'quote_reminder' }),
                () => smsService.sendText(customer.phone!, body, companyId, 'quote_reminder')
            );
            return result(delivered.size ? undefined : undeliveredReason());
        }

        // The company edited this template: send their text on their channel.
        if (gate.customized && gate.event && gate.template) {
            let payUrl = '';
            let dueDate = '';
            if (type === 'INVOICE_SENT' && payload.invoiceId) {
                payUrl = await paymentsService.getPayLinkForInvoice(payload.invoiceId, companyId);
                const invoice = await prisma.invoice.findFirst({
                    where: { id: payload.invoiceId, companyId },
                    select: { dueDate: true },
                });
                if (invoice?.dueDate) dueDate = formatDate(invoice.dueDate);
            }
            const rendered = renderNotificationTemplate(
                gate.template,
                buildTemplateVars(gate.event, {
                    customerName: customer.name,
                    companyName: company.name,
                    payload,
                    payUrl,
                    dueDate,
                    formatMoney,
                })
            );
            const trackingUrl = String(payload.trackingUrl ?? '');
            // Never drop the live-tracking link just because the custom text omits it.
            const body =
                gate.event === 'TECH_EN_ROUTE' && trackingUrl && !rendered.body.includes(trackingUrl)
                    ? `${rendered.body}\nTrack live: ${trackingUrl}`
                    : rendered.body;
            const channel = await deliverCustom(
                customer, companyId, company.name, rendered.channel, rendered.subject, body, waEnabled,
                `custom_${gate.event.toLowerCase()}`,
                type === 'INVOICE_SENT' && payload.invoiceId
                    ? () => invoicePdfAttachment(payload.invoiceId, companyId)
                    : undefined
            );
            if (channel) delivered.add(channel);
            return result(delivered.size ? undefined : undeliveredReason());
        }

        switch (type) {
            case 'JOB_EN_ROUTE': {
                const techName = payload.techName ?? 'Your technician';
                const trackingUrl = payload.trackingUrl || undefined;
                await viaPhone(
                    () => whatsappService.sendJobEnRoute(customer.phone!, {
                        techName, companyName: company.name, trackingUrl, eta: payload.eta || undefined, companyId,
                    }),
                    () => smsService.sendJobEnRoute(
                        customer.phone!,
                        techName,
                        { companyName: company.name, trackingUrl, eta: payload.eta },
                        companyId
                    )
                );
                break;
            }

            case 'JOB_STARTED': {
                const techName = payload.techName ?? 'Your technician';
                await viaPhone(
                    () => whatsappService.sendJobStarted(customer.phone!, techName, companyId),
                    () => smsService.sendJobStarted(customer.phone!, techName, companyId, company.name)
                );
                await emailIfUnreached(
                    `Your ${company.name} technician has arrived`,
                    `${techName} has arrived and started work on your service request.\n\n${company.name}`,
                    'job_started'
                );
                break;
            }

            case 'JOB_COMPLETED':
                await viaPhone(
                    () => whatsappService.sendJobCompleted(customer.phone!, payload.jobTitle ?? 'Service', company.name, companyId),
                    () => smsService.sendJobCompleted(customer.phone!, payload.jobTitle ?? 'Service', companyId, company.name)
                );
                break;

            case 'INVOICE_SENT': {
                if (!payload.invoiceId) break;
                const payUrl = await paymentsService.getPayLinkForInvoice(payload.invoiceId, companyId);
                const invoiceNumber = payload.invoiceNumber ?? String(payload.invoiceId).slice(0, 8);
                const total = formatMoney(payload.total);
                // Money taken on site can settle an invoice before it is sent.
                const paid = Number(payload.total) <= 0;
                const pdf = customer.email ? await invoicePdfAttachment(payload.invoiceId, companyId) : undefined;
                await viaEmail(() =>
                    emailService.sendInvoice(
                        customer.email!,
                        { id: payload.invoiceId, total: payload.total ?? 0, payUrl, invoiceNumber, companyName: company.name, paid },
                        companyId,
                        pdf
                    )
                );
                await viaPhone(
                    () => paid
                        ? whatsappService.sendUpdate(customer.phone!, {
                            companyName: company.name, body: `Invoice ${invoiceNumber} is paid in full, thank you. View it: ${payUrl}`, companyId, template: 'invoice_sent',
                        })
                        : whatsappService.sendInvoice(customer.phone!, {
                            invoiceNumber, total, payUrl, companyName: company.name, companyId,
                        }),
                    () => smsService.sendInvoice(customer.phone!, { invoiceNumber, total, payUrl, companyName: company.name, paid }, companyId),
                    false
                );
                break;
            }

            case 'INVOICE_REMINDER': {
                if (!payload.invoiceId) break;
                const payUrl = await paymentsService.getPayLinkForInvoice(payload.invoiceId, companyId);
                const invoiceNumber = payload.invoiceNumber ?? String(payload.invoiceId).slice(0, 8);
                const balance = formatMoney(payload.balance);
                const dueText = describeDue(payload.dueDate, formatDate);
                await viaEmail(() =>
                    emailService.sendInvoiceReminder(
                        customer.email!,
                        {
                            id: payload.invoiceId, invoiceNumber, balance: payload.balance ?? 0, dueText, payUrl,
                            companyName: company.name, customerName: customer.name,
                        },
                        companyId
                    )
                );
                const text = `${company.name}: invoice ${invoiceNumber} has ${balance} outstanding (${dueText}). Please pay here: ${payUrl}`;
                await viaPhone(
                    () => whatsappService.sendUpdate(customer.phone!, {
                        companyName: company.name, body: text.slice(company.name.length + 2), companyId, template: 'invoice_reminder',
                    }),
                    () => smsService.sendInvoiceReminder(
                        customer.phone!, { invoiceNumber, balance, dueText, payUrl, companyName: company.name }, companyId
                    ),
                    false
                );
                break;
            }

            case 'PAYMENT_RECEIPT': {
                const invoiceNumber = payload.invoiceNumber ?? (payload.invoiceId ? String(payload.invoiceId).slice(0, 8) : '');
                const amount = formatMoney(payload.amount);
                const balanceText =
                    payload.balance == null
                        ? ''
                        : Number(payload.balance) > 0
                          ? `Balance still due: ${formatMoney(payload.balance)}.`
                          : 'Your invoice is now paid in full.';
                await viaEmail(() =>
                    emailService.sendPaymentReceipt(
                        customer.email!,
                        { id: payload.invoiceId, amount: payload.amount, invoiceNumber, balance: payload.balance, companyName: company.name },
                        companyId
                    )
                );
                await viaPhone(
                    () => whatsappService.sendUpdate(customer.phone!, {
                        companyName: company.name,
                        body: `Thank you, we received ${amount} for invoice ${invoiceNumber}. ${balanceText}`.trim(),
                        companyId,
                        template: 'payment_receipt',
                    }),
                    () => smsService.sendPaymentReceipt(
                        customer.phone!, { invoiceNumber, amount, balanceText, companyName: company.name }, companyId
                    ),
                    false
                );
                break;
            }

            case 'APPOINTMENT_REMINDER':
                await viaPhone(
                    () => whatsappService.sendAppointmentReminder(customer.phone!, payload.when, company.name, companyId),
                    () => smsService.sendAppointmentReminder(customer.phone!, payload.when, companyId, company.name)
                );
                await emailIfUnreached(
                    `Appointment reminder from ${company.name}`,
                    `Reminder: your appointment with ${company.name} is on ${payload.when}.\n\n${company.name}`,
                    'appointment_reminder'
                );
                break;

            case 'DEPOSIT_RECEIPT': {
                const text =
                    `Thank you, we received your deposit of ${formatMoney(payload.amount)} for quote ${payload.quoteNumber}.` +
                    (payload.calledOff
                        ? ' The work is not going ahead, so we will be in touch about your refund.'
                        : payload.due > 0
                        ? ` ${formatMoney(payload.due)} of the deposit is still due.`
                        : ' It comes off your final invoice.');
                await viaEmail(() =>
                    emailService.sendRaw(
                        customer.email!,
                        `Deposit received for quote ${payload.quoteNumber} - ${company.name}`,
                        `Hi ${customer.name},\n\n${text}\n\nKind regards,\n${company.name}`,
                        companyId,
                        company.name,
                        'deposit_receipt'
                    )
                );
                await viaPhone(
                    () => whatsappService.sendUpdate(customer.phone!, {
                        companyName: company.name, body: text, companyId, template: 'deposit_receipt',
                    }),
                    () => smsService.sendText(customer.phone!, `${company.name}: ${text}`, companyId, 'deposit_receipt'),
                    false
                );
                break;
            }

            case 'ESTIMATE_APPROVED': {
                const quoteNumber = payload.quoteNumber ?? String(payload.estimateId ?? '').slice(0, 8);
                const text =
                    `Thank you, we received your signed quote ${quoteNumber} for ${formatMoney(payload.total)}.` +
                    (payload.deposit > 0 ? ` To confirm the work, please pay the deposit of ${formatMoney(payload.deposit)}.` : '') +
                    (payload.viewUrl ? ` You can view it here: ${payload.viewUrl}` : '');
                await viaEmail(() =>
                    emailService.sendRaw(
                        customer.email!,
                        `Quote ${quoteNumber} accepted - ${company.name}`,
                        `Hi ${customer.name},\n\n${text}\n\nWe will be in touch to schedule the work.\n\nKind regards,\n${company.name}`,
                        companyId,
                        company.name,
                        'estimate_approved'
                    )
                );
                await viaPhone(
                    () => whatsappService.sendUpdate(customer.phone!, {
                        companyName: company.name, body: text, companyId, template: 'estimate_approved',
                    }),
                    () => smsService.sendText(customer.phone!, `${company.name}: ${text}`, companyId, 'estimate_approved'),
                    false
                );
                break;
            }

            case 'ESTIMATE_SENT': {
                const total = formatMoney(payload.total);
                await viaEmail(() =>
                    emailService.sendEstimate(
                        customer.email!,
                        {
                            id: payload.estimateId, total: payload.total ?? 0, viewUrl: payload.viewUrl ?? '',
                            companyName: company.name, quoteNumber: payload.quoteNumber ?? null,
                        },
                        companyId
                    )
                );
                // The approval link always goes to the phone too: quotes are often read on WhatsApp/SMS first.
                await viaPhone(
                    () => whatsappService.sendEstimate(customer.phone!, {
                        total, viewUrl: payload.viewUrl ?? '', companyName: company.name, companyId,
                    }),
                    () => smsService.sendEstimate(customer.phone!, total, payload.viewUrl ?? '', companyId, company.name)
                );
                break;
            }

            case 'JOB_CANCELED': {
                const when = payload.when ? ` on ${payload.when}` : '';
                const body =
                    `${company.name}: your appointment${when} for "${payload.jobTitle ?? 'your job'}" has been cancelled. ` +
                    'Please contact us if you would like to rebook.';
                const channel = await deliverCustom(customer, companyId, company.name, 'SMS', 'Appointment cancelled', body, waEnabled, 'job_canceled');
                if (channel) delivered.add(channel);
                break;
            }

            case 'JOB_RESCHEDULED': {
                const when = payload.when ? ` to ${payload.when}` : '';
                const body =
                    `${company.name}: your appointment for "${payload.jobTitle ?? 'your job'}" has been moved${when}. ` +
                    'Please contact us if that time does not suit you.';
                const channel = await deliverCustom(customer, companyId, company.name, 'SMS', 'Appointment rescheduled', body, waEnabled, 'job_rescheduled');
                if (channel) delivered.add(channel);
                break;
            }

            case 'REVIEW_REQUEST':
                if (customer.phone && waEnabled && payload.reviewUrl) {
                    const r = await whatsappService.sendReviewRequest(
                        customer.phone, company.name, payload.reviewUrl, companyId
                    );
                    if (r?.ok) delivered.add(r.channel ?? 'WHATSAPP');
                }
                if (payload.reviewUrl) {
                    await viaEmail(() =>
                        emailService.sendReviewRequest(customer.email!, company.name, payload.reviewUrl, companyId)
                    );
                }
                break;
        }

        return result(delivered.size ? undefined : undeliveredReason());
    },
};
