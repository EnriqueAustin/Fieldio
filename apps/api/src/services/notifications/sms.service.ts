import twilio from "twilio";
import { prisma } from "@fieldio/database";
import { config } from "../../config/env";
import { logger } from "../../utils/logger";
import { handleUnconfiguredProvider } from "./provider-stub";
import { isPhoneOptedOut, OPT_OUT_FOOTER } from "./opt-out";
import { canReceiveSms } from "../../utils/phone";

let twilioClient: ReturnType<typeof twilio> | null = null;

const getTwilio = () => {
  if (
    !config.TWILIO_ACCOUNT_SID ||
    !config.TWILIO_AUTH_TOKEN ||
    !config.TWILIO_FROM_NUMBER
  ) {
    return null;
  }
  if (!twilioClient) {
    twilioClient = twilio(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN);
  }
  return twilioClient;
};

const send = async (params: {
  to: string;
  body: string;
  template: string;
  companyId?: string;
  payload?: Record<string, unknown>;
  /** Only for the STOP/START confirmation itself. */
  ignoreOptOut?: boolean;
}) => {
  if (
    !params.ignoreOptOut &&
    (await isPhoneOptedOut(params.companyId, params.to))
  ) {
    await prisma.notificationLog
      .create({
        data: {
          companyId: params.companyId ?? "",
          channel: "SMS",
          toAddress: params.to,
          template: params.template,
          status: "SKIPPED",
          error: "Recipient opted out (STOP)",
        },
      })
      .catch(() => null);
    logger.info(
      { companyId: params.companyId, template: params.template },
      "SMS skipped: recipient opted out",
    );
    return {
      ok: false,
      optedOut: true,
      error: "Recipient opted out of SMS/WhatsApp",
    };
  }

  if (!canReceiveSms(params.to)) {
    await prisma.notificationLog
      .create({
        data: {
          companyId: params.companyId ?? "",
          channel: "SMS",
          toAddress: params.to,
          template: params.template,
          status: "SKIPPED",
          error: "Not a mobile number",
        },
      })
      .catch(() => null);
    return { ok: false, notMobile: true, error: "Not a mobile number" };
  }

  const log = await prisma.notificationLog
    .create({
      data: {
        companyId: params.companyId ?? "",
        channel: "SMS",
        toAddress: params.to,
        template: params.template,
        payload: params.payload as any,
        status: "QUEUED",
      },
    })
    .catch(() => null);

  const client = getTwilio();
  if (!client) {
    return handleUnconfiguredProvider({
      logId: log?.id,
      channel: "SMS",
      missing: "TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_FROM_NUMBER",
      devLog: () => logger.info(`[SMS:DEV] To: ${params.to} | ${params.body}`),
    });
  }

  try {
    const msg = await client.messages.create({
      from: config.TWILIO_FROM_NUMBER!,
      to: params.to,
      body: params.body,
    });
    if (log) {
      await prisma.notificationLog
        .update({
          where: { id: log.id },
          data: { status: "SENT", providerId: msg.sid },
        })
        .catch(() => undefined);
    }
    return { ok: true, sid: msg.sid };
  } catch (err: any) {
    logger.error({ err: err.message }, "SMS send failed");
    if (log) {
      await prisma.notificationLog
        .update({
          where: { id: log.id },
          data: { status: "FAILED", error: err.message },
        })
        .catch(() => undefined);
    }
    return { ok: false, error: err.message };
  }
};

/** En-route SMS: company-branded; tracking link and ETA only when we have them. */
export const buildEnRouteText = (
  techName: string,
  opts: { companyName?: string; trackingUrl?: string; eta?: string } = {},
) => {
  const brand = opts.companyName
    ? `${opts.companyName} technician`
    : "technician";
  const subject =
    techName === "Your technician"
      ? `Your ${brand}`
      : `Your ${brand} ${techName}`;
  return (
    `${subject} is on the way${opts.eta ? ` (ETA ${opts.eta})` : ""}.` +
    (opts.trackingUrl ? ` Track live: ${opts.trackingUrl}` : "")
  );
};

// Reminders and chasers, not replies to something the customer just did.
const OPT_OUT_FOOTER_TEMPLATES = new Set([
  "appointment_reminder",
  "dunning_reminder",
  "invoice_reminder",
  "review_request",
]);

const brandPrefix = (companyName?: string) =>
  companyName ? `${companyName}: ` : "";

export const withOptOutFooter = (template: string, body: string) =>
  OPT_OUT_FOOTER_TEMPLATES.has(template) && !body.includes(OPT_OUT_FOOTER)
    ? `${body} ${OPT_OUT_FOOTER}`
    : body;

export const smsService = {
  sendText: (
    phone: string,
    body: string,
    companyId?: string,
    template = "inbox_reply",
  ) =>
    send({
      to: phone,
      template,
      companyId,
      body: withOptOutFooter(template, body),
    }),

  sendJobEnRoute: (
    phone: string,
    techName: string,
    opts: { companyName?: string; trackingUrl?: string; eta?: string } = {},
    companyId?: string,
  ) =>
    send({
      to: phone,
      template: "job_en_route",
      companyId,
      body: buildEnRouteText(techName, opts),
    }),

  sendJobStarted: (
    phone: string,
    techName: string,
    companyId?: string,
    companyName?: string,
  ) =>
    send({
      to: phone,
      template: "job_started",
      companyId,
      body: `${brandPrefix(companyName)}${techName} has arrived and started work on your service request.`,
    }),

  sendJobCompleted: (
    phone: string,
    jobTitle: string,
    companyId?: string,
    companyName?: string,
  ) =>
    send({
      to: phone,
      template: "job_completed",
      companyId,
      body: `${brandPrefix(companyName)}your job "${jobTitle}" is complete. Thank you for choosing ${companyName ?? "us"}!`,
    }),

  sendAppointmentReminder: (
    phone: string,
    when: string,
    companyId?: string,
    companyName?: string,
  ) =>
    send({
      to: phone,
      template: "appointment_reminder",
      companyId,
      body: withOptOutFooter(
        "appointment_reminder",
        `Reminder: your appointment${companyName ? ` with ${companyName}` : ""} is on ${when}.`,
      ),
    }),

  sendEstimate: (
    phone: string,
    total: string,
    viewUrl: string,
    companyId?: string,
    companyName?: string,
  ) =>
    send({
      to: phone,
      template: "estimate_sent",
      companyId,
      body: `Your quote${companyName ? ` from ${companyName}` : ""} for ${total} is ready. Approve or decline here: ${viewUrl}`,
    }),

  sendInvoice: (
    phone: string,
    opts: {
      invoiceNumber: string;
      total: string;
      payUrl: string;
      companyName: string;
      paid?: boolean;
    },
    companyId?: string,
  ) =>
    send({
      to: phone,
      template: "invoice_sent",
      companyId,
      body: opts.paid
        ? `${opts.companyName}: invoice ${opts.invoiceNumber} is paid in full, thank you. View it: ${opts.payUrl}`
        : `${opts.companyName}: invoice ${opts.invoiceNumber} for ${opts.total} is ready. View and pay: ${opts.payUrl}`,
    }),

  sendInvoiceReminder: (
    phone: string,
    opts: {
      invoiceNumber: string;
      balance: string;
      dueText: string;
      payUrl: string;
      companyName: string;
    },
    companyId?: string,
  ) =>
    send({
      to: phone,
      template: "invoice_reminder",
      companyId,
      body: withOptOutFooter(
        "invoice_reminder",
        `${opts.companyName}: invoice ${opts.invoiceNumber} has ${opts.balance} outstanding (${opts.dueText}). Please pay here: ${opts.payUrl}`,
      ),
    }),

  sendPaymentReceipt: (
    phone: string,
    opts: {
      invoiceNumber: string;
      amount: string;
      balanceText: string;
      companyName: string;
    },
    companyId?: string,
  ) =>
    send({
      to: phone,
      template: "payment_receipt",
      companyId,
      body: `${opts.companyName}: thank you, we received ${opts.amount} for invoice ${opts.invoiceNumber}. ${opts.balanceText}`,
    }),

  sendOptOutConfirmation: (phone: string, body: string, companyId: string) =>
    send({
      to: phone,
      template: "opt_out_confirmation",
      companyId,
      body,
      ignoreOptOut: true,
    }),
};
