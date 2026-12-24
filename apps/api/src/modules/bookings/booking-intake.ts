import { toSaE164 } from "../../utils/phone";
import type { Prisma } from "@prisma/client";
import { config } from "../../config/env";
import { prisma } from "@fieldio/database";
import { logger } from "../../utils/logger";
import { normalizeCompanySettings } from "../company/company-settings";
import { whatsappService } from "../../services/notifications/whatsapp.service";
import { smsService } from "../../services/notifications/sms.service";
import { emailService } from "../../services/notifications/email.service";
import { OPT_OUT_FOOTER } from "../../services/notifications/opt-out";

// Hint only: these also match "flood lights", "smoke detector", "not urgent",
// so they never set priority or change the customer's message.
const URGENT_HINTS = [
  /\bburst\b/i,
  /\bflood(ed|ing)\b/i,
  /\bgas leak\b/i,
  /\bsmell(s|ing)? (of )?gas\b/i,
  /\bsparks?\b/i,
  /\bno (water|power|electricity|hot water)\b/i,
  /\bwater everywhere\b/i,
  /\b(please come )?urgently\b/i,
  /\bshock(ed)?\b/i,
];

/** The request text reads like an emergency, though the customer didn't say so. */
export function looksUrgent(input: {
  serviceType?: string | null;
  description?: string | null;
}) {
  const text = `${input.serviceType ?? ""} ${input.description ?? ""}`;
  return URGENT_HINTS.some((re) => re.test(text));
}

const digits = (v?: string | null) => (v ?? "").replace(/\D/g, "");

/** SA numbers are saved as 082…, +27 82…, 27 82…; compare on the last 9 digits. */
export function samePhone(a?: string | null, b?: string | null) {
  const x = digits(a);
  const y = digits(b);
  return x.length >= 9 && y.length >= 9 && x.slice(-9) === y.slice(-9);
}

const nameTokens = (name?: string | null) =>
  (name ?? "")
    .toLowerCase()
    .split(/[^a-zÀ-ɏ]+/)
    .filter((t) => t.length >= 2);

/** Shares a first or last name, so a typed-in email or number alone can't merge strangers. */
function namesOverlap(a?: string | null, b?: string | null) {
  const x = new Set(nameTokens(a));
  return nameTokens(b).some((t) => x.has(t));
}

const mostRecentlyUpdated = <T extends { updatedAt?: Date | null }>(rows: T[]) =>
  [...rows].sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));

/**
 * The booking's customer: the one already linked, a live customer with the
 * same email or phone and an overlapping name (the most recently updated when
 * several match), or a new one. An archived customer is never reused; a repeat
 * customer who only exists archived gets a fresh record.
 */
export async function resolveBookingCustomer(
  tx: Prisma.TransactionClient,
  companyId: string,
  booking: {
    customerId: string | null;
    name: string;
    email: string | null;
    phone: string | null;
  },
) {
  if (booking.customerId) {
    const linked = await tx.customer.findFirst({
      where: {
        id: booking.customerId,
        companyId,
        deletedAt: null,
        status: { not: "ARCHIVED" },
      },
    });
    if (linked) return linked;
  }
  const email = booking.email?.trim().toLowerCase();
  if (email) {
    const byEmail = await tx.customer.findMany({
      where: {
        companyId,
        deletedAt: null,
        status: { not: "ARCHIVED" },
        email: { equals: email, mode: "insensitive" },
      },
      take: 10,
    });
    const match = mostRecentlyUpdated(byEmail).find((c) => namesOverlap(c.name, booking.name));
    if (match) return match;
  }
  const tail = digits(booking.phone).slice(-9);
  if (tail.length === 9) {
    // Numbers are stored with spaces ("082 555 0101"); the last 4 digits are
    // nearly always contiguous, so narrow on those and compare exactly here.
    const candidates = await tx.customer.findMany({
      where: {
        companyId,
        deletedAt: null,
        status: { not: "ARCHIVED" },
        phone: { contains: tail.slice(-4) },
      },
      take: 50,
    });
    const match = mostRecentlyUpdated(candidates).find(
      (c) =>
        samePhone(c.phone, booking.phone) && namesOverlap(c.name, booking.name),
    );
    if (match) return match;
  }
  return tx.customer.create({
    data: {
      companyId,
      name: booking.name,
      email: booking.email,
      phone: booking.phone,
    },
  });
}

/** Reuse the customer's site at this address when there is one. */
export async function resolveBookingProperty(
  tx: Prisma.TransactionClient,
  companyId: string,
  customerId: string,
  booking: {
    addressLine1: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
  },
) {
  const line1 = booking.addressLine1?.trim();
  if (line1) {
    const existing = await tx.property.findFirst({
      where: {
        companyId,
        customerId,
        addressLine1: { equals: line1, mode: "insensitive" },
      },
    });
    if (existing) return existing;
  } else {
    const only = await tx.property.findMany({
      where: { companyId, customerId },
      take: 2,
    });
    if (only.length === 1) return only[0];
  }
  return tx.property.create({
    data: {
      companyId,
      customerId,
      addressLine1: line1 || "Address to confirm",
      city: booking.city ?? "",
      state: booking.state ?? "",
      zip: booking.zip ?? "",
    },
  });
}

const ACK_COMPANY_HOURLY_CAP = 20;
const DAY_MS = 86_400_000;

/**
 * Whether this booking may trigger an outbound acknowledgement. The public form
 * is anonymous, so: at most one per phone/email per day, and a per-company
 * hourly cap, which keeps it from being a free SMS/email cannon.
 */
async function ackAllowed(
  companyId: string,
  bookingId: string,
  phone: string | null,
  email: string | null,
) {
  const since = new Date(Date.now() - DAY_MS);
  const [lastHour, recent] = await Promise.all([
    prisma.bookingRequest.count({
      where: {
        companyId,
        createdAt: { gte: new Date(Date.now() - 3_600_000) },
      },
    }),
    prisma.bookingRequest.findMany({
      where: { companyId, createdAt: { gte: since }, id: { not: bookingId } },
      select: { phone: true, email: true },
      take: 500,
    }),
  ]);
  if (lastHour > ACK_COMPANY_HOURLY_CAP) return false;
  const mail = email?.trim().toLowerCase();
  return !recent.some(
    (r) =>
      (phone && samePhone(r.phone, phone)) ||
      (mail && r.email?.trim().toLowerCase() === mail),
  );
}

/**
 * "We've got your request" to the customer: WhatsApp when the company uses it
 * (falling back to SMS if it isn't delivered), plus email when given. SA numbers
 * only; respects the company's notification switch. Never throws.
 */
export async function acknowledgeBooking(
  company: { id: string; name: string; settings: unknown },
  booking: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    preferredDate: Date | null;
    urgent: boolean;
  },
  windowMinutes: number,
) {
  try {
    const settings = normalizeCompanySettings(company.settings as any);
    if (!settings.notifications?.enabled) return;
    // Without the bot check, anyone could use the form to message other people's numbers.
    if (process.env.NODE_ENV === "production" && !config.TURNSTILE_SECRET_KEY) {
      logger.warn(
        { companyId: company.id },
        "Booking acknowledgement skipped: TURNSTILE_SECRET_KEY is not set",
      );
      return;
    }
    if (
      !(await ackAllowed(company.id, booking.id, booking.phone, booking.email))
    ) {
      logger.info(
        { companyId: company.id },
        "Booking acknowledgement skipped (rate limit)",
      );
      return;
    }
    const tz = settings.regional?.timezone || "Africa/Johannesburg";
    // Letters only: the name comes from an anonymous form and must not carry links.
    const first =
      (booking.name.trim().split(/\s+/)[0] ?? "")
        .replace(/[^\p{L}'-]/gu, "")
        .slice(0, 30) || "there";
    let when = "";
    if (booking.preferredDate) {
      const end = new Date(
        booking.preferredDate.getTime() + windowMinutes * 60_000,
      );
      const day = new Intl.DateTimeFormat("en-ZA", {
        timeZone: tz,
        weekday: "short",
        day: "numeric",
        month: "short",
      }).format(booking.preferredDate);
      const t = new Intl.DateTimeFormat("en-ZA", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      when = ` for ${day}, ${t.format(booking.preferredDate)}–${t.format(end)}`;
    }
    const text = booking.urgent
      ? `Hi ${first}, ${company.name} here. We've got your urgent request${when} and will call you as soon as possible.`
      : `Hi ${first}, thanks for contacting ${company.name}. We've got your request${when} and will confirm the time with you shortly.`;

    const phone = toSaE164(booking.phone);
    if (phone) {
      // First contact with this number: tell them how to stop messages (POPIA).
      const textWithOptOut = `${text} ${OPT_OUT_FOOTER}`;
      const useWhatsapp =
        settings.integrations?.whatsapp?.enabled &&
        whatsappService.isConfigured();
      // The WhatsApp template falls back to SMS by itself.
      if (useWhatsapp) {
        await whatsappService.sendUpdate(phone, {
          companyName: company.name,
          body: textWithOptOut,
          companyId: company.id,
          template: "booking_received",
        });
      } else {
        await smsService.sendText(
          phone,
          textWithOptOut,
          company.id,
          "booking_received",
        );
      }
    }
    if (booking.email) {
      await emailService.sendRaw(
        booking.email,
        `${company.name}: we've got your request`,
        text,
        company.id,
      );
    }
  } catch (err) {
    logger.warn(
      { err, companyId: company.id },
      "Booking acknowledgement not sent",
    );
  }
}
