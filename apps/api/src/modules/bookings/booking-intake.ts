import type { Prisma } from '@prisma/client';
import { logger } from '../../utils/logger';
import { normalizeCompanySettings } from '../company/company-settings';
import { whatsappService } from '../../services/notifications/whatsapp.service';
import { smsService } from '../../services/notifications/sms.service';
import { emailService } from '../../services/notifications/email.service';

const URGENT_PATTERNS = [
    /\bburst\b/i,
    /\bflood(ed|ing)?\b/i,
    /\bgas leak\b/i,
    /\bsmell(s|ing)? (of )?gas\b/i,
    /\bsparks?\b/i,
    /\bsmok(e|ing)\b/i,
    /\bno (water|power|electricity|hot water)\b/i,
    /\bwater everywhere\b/i,
    /\bemergency\b/i,
    /\burgent(ly)?\b/i,
    /\bshock(ed)?\b/i,
];

/** Ticked "emergency", or the request reads like one. */
export function isUrgentRequest(input: { urgent?: boolean; serviceType?: string | null; description?: string | null }) {
    if (input.urgent) return true;
    const text = `${input.serviceType ?? ''} ${input.description ?? ''}`;
    return URGENT_PATTERNS.some((re) => re.test(text));
}

const digits = (v?: string | null) => (v ?? '').replace(/\D/g, '');

/** SA numbers are saved as 082…, +27 82…, 27 82…; compare on the last 9 digits. */
export function samePhone(a?: string | null, b?: string | null) {
    const x = digits(a);
    const y = digits(b);
    return x.length >= 9 && y.length >= 9 && x.slice(-9) === y.slice(-9);
}

/**
 * The booking's customer: the one already linked, an existing customer with the
 * same phone or email, or a new one. Stops repeat callers being duplicated.
 */
export async function resolveBookingCustomer(
    tx: Prisma.TransactionClient,
    companyId: string,
    booking: { customerId: string | null; name: string; email: string | null; phone: string | null },
) {
    if (booking.customerId) {
        const linked = await tx.customer.findFirst({ where: { id: booking.customerId, companyId } });
        if (linked) return linked;
    }
    const email = booking.email?.trim().toLowerCase();
    if (email) {
        const byEmail = await tx.customer.findFirst({ where: { companyId, email: { equals: email, mode: 'insensitive' } } });
        if (byEmail) return byEmail;
    }
    const tail = digits(booking.phone).slice(-9);
    if (tail.length === 9) {
        // Numbers are stored with spaces ("082 555 0101"); the last 4 digits are
        // nearly always contiguous, so narrow on those and compare exactly here.
        const candidates = await tx.customer.findMany({
            where: { companyId, phone: { contains: tail.slice(-4) } },
            take: 50,
        });
        const byPhone = candidates.find((c) => samePhone(c.phone, booking.phone));
        if (byPhone) return byPhone;
    }
    return tx.customer.create({
        data: { companyId, name: booking.name, email: booking.email, phone: booking.phone },
    });
}

/** Reuse the customer's site at this address when there is one. */
export async function resolveBookingProperty(
    tx: Prisma.TransactionClient,
    companyId: string,
    customerId: string,
    booking: { addressLine1: string | null; city: string | null; state: string | null; zip: string | null },
) {
    const line1 = booking.addressLine1?.trim();
    if (line1) {
        const existing = await tx.property.findFirst({
            where: { companyId, customerId, addressLine1: { equals: line1, mode: 'insensitive' } },
        });
        if (existing) return existing;
    } else {
        const only = await tx.property.findMany({ where: { companyId, customerId }, take: 2 });
        if (only.length === 1) return only[0];
    }
    return tx.property.create({
        data: {
            companyId,
            customerId,
            addressLine1: line1 || 'Address to confirm',
            city: booking.city ?? '',
            state: booking.state ?? '',
            zip: booking.zip ?? '',
        },
    });
}

/**
 * "We've got your request" to the customer: WhatsApp when the company uses it,
 * else SMS, plus email when given. Respects the company's notification master
 * switch. Never throws: the booking is already saved.
 */
export async function acknowledgeBooking(
    company: { id: string; name: string; settings: unknown },
    booking: { name: string; phone: string | null; email: string | null; preferredDate: Date | null; urgent: boolean },
    windowMinutes: number,
) {
    try {
        const settings = normalizeCompanySettings(company.settings as any);
        if (!settings.notifications?.enabled) return;
        const tz = settings.regional?.timezone || 'Africa/Johannesburg';
        const first = booking.name.trim().split(/\s+/)[0] || 'there';
        let when = '';
        if (booking.preferredDate) {
            const end = new Date(booking.preferredDate.getTime() + windowMinutes * 60_000);
            const day = new Intl.DateTimeFormat('en-ZA', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(booking.preferredDate);
            const t = new Intl.DateTimeFormat('en-ZA', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });
            when = ` for ${day}, ${t.format(booking.preferredDate)}–${t.format(end)}`;
        }
        const text = booking.urgent
            ? `Hi ${first}, ${company.name} here. We've got your urgent request${when} and will call you as soon as possible.`
            : `Hi ${first}, thanks for contacting ${company.name}. We've got your request${when} and will confirm the time with you shortly.`;

        if (booking.phone) {
            const useWhatsapp = settings.integrations?.whatsapp?.enabled && whatsappService.isConfigured();
            if (useWhatsapp) await whatsappService.sendText(booking.phone, text, company.id, 'booking_received');
            else await smsService.sendText(booking.phone, text, company.id, 'booking_received');
        }
        if (booking.email) {
            await emailService.sendRaw(booking.email, `${company.name}: we've got your request`, text, company.id);
        }
    } catch (err) {
        logger.warn({ err, companyId: company.id }, 'Booking acknowledgement not sent');
    }
}
