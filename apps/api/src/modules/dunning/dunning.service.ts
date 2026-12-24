import { writableCompany } from '../plans/plan';
import { prisma } from '@fieldio/database';
import { logger } from '../../utils/logger';
import { emailService } from '../../services/notifications/email.service';
import { smsService } from '../../services/notifications/sms.service';
import { whatsappService } from '../../services/notifications/whatsapp.service';
import { moneyFormatter } from '../../services/notifications/notification.service';
import { formatDateInTimeZone, timezoneFromSettings, zonedParts } from '../../utils/timezone';
import { paymentsService } from '../payments/payments.service';
import { socketService } from '../../services/socket.service';
import { interpolate } from '../notifications/notification-templates';
import { normalizeCompanySettings } from '../company/company-settings';

type Channel = 'EMAIL' | 'SMS' | 'WHATSAPP';

const DEFAULT_RULES = [
    {
        daysAfterDue: 3,
        channel: 'EMAIL' as const,
        subject: 'Friendly reminder: invoice {{number}} from {{company.name}}',
        body:
            'Hi {{name}},\n\nThis is a friendly reminder that invoice {{number}} has {{balance}} outstanding and is now {{days}} days past due. ' +
            'You can view and pay it here: {{payUrl}}\n\nIf you have already paid, please ignore this message.\n\nThank you,\n{{company.name}}',
    },
    {
        daysAfterDue: 7,
        channel: 'SMS' as const,
        body: '{{company.name}}: invoice {{number}} has {{balance}} outstanding, {{days}} days overdue. Please pay here: {{payUrl}}',
    },
    {
        daysAfterDue: 14,
        channel: 'WHATSAPP' as const,
        body: 'Invoice {{number}} ({{balance}} outstanding) is now {{days}} days overdue. Please pay today or call us to arrange payment: {{payUrl}}',
    },
];

// Hourly sweeps would otherwise fire every step of a long-overdue invoice within hours.
const MIN_DAYS_BETWEEN_REMINDERS = 5;
const DAY_MS = 86_400_000;

// Nobody is chased for money at night or on a Sunday.
const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 18;
const maySendNow = (tz: string) => {
    const { hour, weekday } = zonedParts(new Date(), tz);
    return weekday !== 0 && hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
};

type Recipient = { email: string | null; phone: string | null };

/** Sends on the rule's channel, falling back to another channel the customer has. */
const deliver = async (
    channel: Channel,
    to: Recipient,
    msg: { subject: string; body: string; companyId: string; companyName: string; whatsappLive: boolean }
): Promise<Channel | null> => {
    const viaEmail = async (): Promise<Channel | null> => {
        if (!to.email) return null;
        const r = await emailService.sendRaw(to.email, msg.subject, msg.body, msg.companyId, msg.companyName, 'dunning_reminder');
        return r?.ok ? 'EMAIL' : null;
    };
    const viaSms = async (): Promise<Channel | null> => {
        if (!to.phone) return null;
        const text = msg.body.includes(msg.companyName) ? msg.body : `${msg.companyName}: ${msg.body}`;
        const r = await smsService.sendText(to.phone, text, msg.companyId, 'dunning_reminder');
        return r?.ok ? 'SMS' : null;
    };
    const viaWhatsApp = async (): Promise<Channel | null> => {
        if (!to.phone) return null;
        if (!msg.whatsappLive) return viaSms();
        const r = await whatsappService.sendUpdate(to.phone, {
            companyName: msg.companyName,
            body: msg.body,
            companyId: msg.companyId,
            template: 'dunning_reminder',
            smsFallback: true,
        });
        return r?.ok ? ((r as { channel?: Channel }).channel ?? 'WHATSAPP') : null;
    };
    const order: Record<Channel, (() => Promise<Channel | null>)[]> = {
        EMAIL: [viaEmail, viaSms],
        SMS: [viaSms, viaEmail],
        WHATSAPP: [viaWhatsApp, viaEmail],
    };
    for (const attempt of order[channel]) {
        const used = await attempt();
        if (used) return used;
    }
    return null;
};

export const dunningService = {
    listRules: (companyId: string) =>
        prisma.dunningRule.findMany({
            where: { companyId },
            orderBy: { daysAfterDue: 'asc' },
        }),

    createRule: (companyId: string, data: any) => prisma.dunningRule.create({ data: { companyId, ...data } }),

    updateRule: (id: string, companyId: string, data: any) =>
        prisma.dunningRule.updateMany({ where: { id, companyId }, data }),

    deleteRule: (id: string, companyId: string) => prisma.dunningRule.deleteMany({ where: { id, companyId } }),

    /** Seed default rules for a company if none exist. */
    seedDefaults: async (companyId: string) => {
        const count = await prisma.dunningRule.count({ where: { companyId } });
        if (count > 0) return;
        for (const r of DEFAULT_RULES) {
            await prisma.dunningRule.create({
                data: { companyId, name: `${r.daysAfterDue}-day ${r.channel}`, ...r },
            });
        }
    },

    status: async (companyId: string) => {
        const [company, rules, overdue] = await Promise.all([
            prisma.company.findFirst({ where: { id: companyId }, select: { settings: true } }),
            prisma.dunningRule.count({ where: { companyId, active: true } }),
            prisma.invoice.count({
                where: {
                    companyId,
                    deletedAt: null,
                    status: { in: ['SENT', 'OVERDUE', 'PARTIAL'] },
                    balance: { gt: 0 },
                    dueDate: { lt: new Date(), not: null },
                },
            }),
        ]);
        return {
            enabled: normalizeCompanySettings(company?.settings).modules.dunning,
            activeRules: rules,
            overdueInvoices: overdue,
        };
    },

    /**
     * Sends due reminders and escalates dunningLevel. Escalates one rule at a time
     * (never jumps straight to the last rule) and waits MIN_DAYS_BETWEEN_REMINDERS
     * between messages. Outside sending hours a company is skipped untouched, so its
     * reminders go out on the next sweep that falls inside them. `onlyCompanyId` limits
     * a manual run to the caller's company.
     */
    runSweep: async (onlyCompanyId?: string) => {
        const now = new Date();
        const companies = await prisma.company.findMany({
            where: { ...(onlyCompanyId ? { id: onlyCompanyId } : {}), ...writableCompany(now) },
            select: { id: true, settings: true },
        });
        const enabled = companies.filter((c) => normalizeCompanySettings(c.settings).modules.dunning);
        if (enabled.length === 0) return { sent: 0, scanned: 0, failed: 0, enabled: false, quietHours: false };
        const zoneFor = new Map(enabled.map((c) => [c.id, timezoneFromSettings(c.settings)]));
        const enabledIds = enabled.map((c) => c.id).filter((id) => maySendNow(zoneFor.get(id)!));
        if (enabledIds.length === 0) return { sent: 0, scanned: 0, failed: 0, enabled: true, quietHours: true };
        const waLive = new Map(
            enabled.map((c) => [c.id, normalizeCompanySettings(c.settings).integrations.whatsapp.enabled])
        );
        const currencyFor = new Map(
            enabled.map((c) => [c.id, normalizeCompanySettings(c.settings).regional.currency])
        );

        const invoices = await prisma.invoice.findMany({
            where: {
                companyId: { in: enabledIds },
                deletedAt: null,
                status: { in: ['SENT', 'OVERDUE', 'PARTIAL'] },
                balance: { gt: 0 },
                dueDate: { lt: now, not: null },
            },
            include: {
                job: {
                    include: {
                        customer: { select: { name: true, email: true, phone: true, messagingOptOutAt: true, emailOptOutAt: true } },
                    },
                },
                company: { select: { id: true, name: true } },
            },
            orderBy: [{ dunningLastSentAt: { sort: 'asc', nulls: 'first' } }, { dueDate: 'asc' }],
            take: 500,
        });

        let sent = 0;
        let failed = 0;
        for (const inv of invoices) {
            // A long sweep can run past closing time.
            if (!inv.job || !maySendNow(zoneFor.get(inv.companyId)!)) continue;
            if (inv.dunningLastSentAt && now.getTime() - new Date(inv.dunningLastSentAt).getTime() < MIN_DAYS_BETWEEN_REMINDERS * DAY_MS) {
                continue;
            }
            const daysOverdue = Math.floor((now.getTime() - new Date(inv.dueDate!).getTime()) / DAY_MS);
            const rules = await prisma.dunningRule.findMany({
                where: {
                    companyId: inv.companyId,
                    active: true,
                    daysAfterDue: { lte: daysOverdue },
                },
                orderBy: { daysAfterDue: 'asc' },
            });
            const next = rules.find((r) => r.daysAfterDue > inv.dunningLevel);
            if (!next) continue;

            try {
                const payUrl = await paymentsService.getPayLinkForInvoice(inv.id, inv.companyId);
                const money = moneyFormatter(currencyFor.get(inv.companyId) ?? 'ZAR');
                const number = inv.invoiceNumber || inv.id.slice(0, 8);
                const total = money(inv.total);
                const balance = money(inv.balance ?? inv.total);
                const dueDate = formatDateInTimeZone(inv.dueDate!, zoneFor.get(inv.companyId));
                const vars = {
                    name: inv.job.customer.name,
                    number,
                    total,
                    balance,
                    days: daysOverdue,
                    payUrl,
                    customer: { name: inv.job.customer.name },
                    invoice: { number, total, balance, dueDate, daysOverdue, payUrl },
                    company: { name: inv.company.name },
                };
                const body = interpolate(next.body, vars);
                const subject = interpolate(next.subject || `Invoice {{number}} reminder from {{company.name}}`, vars);
                const customer = inv.job.customer as Recipient & { messagingOptOutAt?: Date | null; emailOptOutAt?: Date | null };
                const recipient: Recipient = {
                    email: customer.emailOptOutAt ? null : customer.email,
                    phone: customer.messagingOptOutAt ? null : customer.phone,
                };

                const used = await deliver(next.channel as Channel, recipient, {
                    subject,
                    body,
                    companyId: inv.companyId,
                    companyName: inv.company.name,
                    whatsappLive: (waLive.get(inv.companyId) ?? false) && whatsappService.isConfigured(),
                });

                if (!used) {
                    failed++;
                    await prisma.dunningEvent.create({
                        data: {
                            companyId: inv.companyId,
                            invoiceId: inv.id,
                            ruleId: next.id,
                            channel: next.channel,
                            status: 'FAILED',
                            error: 'No email address or mobile number that accepts messages',
                        },
                    });
                    // Mark the attempt so the sweep does not retry the same step every hour.
                    await prisma.invoice.update({ where: { id: inv.id }, data: { dunningLastSentAt: now } });
                    continue;
                }

                await prisma.dunningEvent.create({
                    data: {
                        companyId: inv.companyId,
                        invoiceId: inv.id,
                        ruleId: next.id,
                        channel: used,
                    },
                });
                await prisma.invoice.update({
                    where: { id: inv.id },
                    data: {
                        dunningLevel: next.daysAfterDue,
                        dunningLastSentAt: now,
                        status: inv.status === 'SENT' ? 'OVERDUE' : inv.status,
                    },
                });
                socketService.emitToCompany(inv.companyId, 'invoice:dunning_sent', {
                    invoiceId: inv.id,
                    level: next.daysAfterDue,
                });
                sent++;
            } catch (err) {
                failed++;
                logger.error({ err, invoiceId: inv.id }, 'Dunning send failed');
                await prisma.dunningEvent.create({
                    data: {
                        companyId: inv.companyId,
                        invoiceId: inv.id,
                        ruleId: next.id,
                        channel: next.channel,
                        status: 'FAILED',
                        error: (err as Error).message,
                    },
                });
            }
        }
        logger.info({ sent, failed, scanned: invoices.length }, 'Dunning sweep complete');
        return { sent, failed, scanned: invoices.length, enabled: true, quietHours: false };
    },
};

export const startDunningScheduler = () => {
    const interval = 60 * 60 * 1000;
    const run = async () => {
        try {
            await dunningService.runSweep();
        } catch (err) {
            logger.error({ err }, 'Dunning sweep crashed');
        }
    };
    setInterval(run, interval);
    setTimeout(run, 30_000);
};
