import { prisma } from "@fieldio/database";
import { config } from "../../config/env";
import { logger } from "../../utils/logger";
import { handleUnconfiguredProvider } from "./provider-stub";
import { smsService, buildEnRouteText } from "./sms.service";
import { isPhoneOptedOut } from "./opt-out";

const isConfigured = () =>
  Boolean(config.WHATSAPP_API_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID);

/**
 * Message templates to submit in Meta Business Manager (category Utility,
 * language from WHATSAPP_TEMPLATE_LANG). Names and {{n}} order must match
 * exactly. DEPLOY.md lists the same text for whoever registers them.
 */
export const WHATSAPP_TEMPLATES = {
  fieldio_job_en_route: "Your {{1}} technician {{2}} is on the way. {{3}}",
  fieldio_job_started:
    "{{1}} has arrived and started work on your service request.",
  fieldio_job_completed:
    'Your job "{{1}}" is complete. Thank you for choosing {{2}}.',
  fieldio_invoice:
    "Invoice {{1}} for {{2}} from {{3}} is ready. View and pay: {{4}}",
  fieldio_appointment_reminder:
    "Reminder: your appointment with {{1}} is on {{2}}. Reply to confirm or reschedule.",
  fieldio_estimate:
    "Your quote from {{1}} for {{2}} is ready. View it here: {{3}}",
  fieldio_review_request:
    "Thanks for choosing {{1}}! We would love your feedback: {{2}}",
  fieldio_update: "Message from {{1}}: {{2}}",
} as const;

export type WhatsAppTemplate = keyof typeof WHATSAPP_TEMPLATES;

type Result =
  | {
      ok: true;
      id?: string | null;
      channel: "WHATSAPP" | "SMS";
      fellBack?: boolean;
    }
  | { ok: false; error: string; optedOut?: boolean };

// Meta rejects template parameters that are empty or contain newlines, tabs or 4+ spaces.
export const templateParam = (value: string) =>
  value
    .replace(/\s*[\r\n\t]+\s*/g, " ")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, 1000) || "-";

const graphUrl = () =>
  `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`;

const post = async (message: Record<string, unknown>) => {
  const response = await fetch(graphUrl(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.WHATSAPP_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...message }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await response.json().catch(() => ({}))) as any;
  if (!response.ok)
    throw new Error(data.error?.message ?? `HTTP ${response.status}`);
  return (data.messages?.[0]?.id as string | undefined) ?? null;
};

const send = async (params: {
  to: string;
  template: string;
  companyId?: string;
  message: Record<string, unknown>;
  devText: string;
  /** Sent by SMS if WhatsApp refuses now or reports a failed delivery later. */
  smsFallback?: string;
  /** Only for the STOP/START confirmation itself. */
  ignoreOptOut?: boolean;
}): Promise<Result> => {
  const phone = params.to.replace(/[^0-9+]/g, "");
  if (!params.ignoreOptOut && (await isPhoneOptedOut(params.companyId, phone))) {
    await prisma.notificationLog
      .create({
        data: {
          companyId: params.companyId ?? "",
          channel: "WHATSAPP",
          toAddress: phone,
          template: params.template,
          status: "SKIPPED",
          error: "Recipient opted out (STOP)",
        },
      })
      .catch(() => null);
    logger.info(
      { companyId: params.companyId, template: params.template },
      "WhatsApp skipped: recipient opted out",
    );
    return { ok: false, optedOut: true, error: "Recipient opted out of SMS/WhatsApp" };
  }
  const log = await prisma.notificationLog
    .create({
      data: {
        companyId: params.companyId ?? "",
        channel: "WHATSAPP",
        toAddress: phone,
        template: params.template,
        payload: params.smsFallback
          ? { smsFallback: params.smsFallback }
          : undefined,
        status: "QUEUED",
      },
    })
    .catch(() => null);

  const fallBack = async (error: string): Promise<Result> => {
    if (!params.smsFallback) return { ok: false, error };
    const sms: any = await smsService.sendText(
      phone,
      params.smsFallback,
      params.companyId,
      params.template,
    );
    return sms?.ok === false
      ? { ok: false, error: `${error}; SMS: ${sms.error}` }
      : { ok: true, channel: "SMS", fellBack: true };
  };

  if (!isConfigured()) {
    const r = await handleUnconfiguredProvider({
      logId: log?.id,
      channel: "WHATSAPP",
      missing: "WHATSAPP_API_TOKEN/WHATSAPP_PHONE_NUMBER_ID",
      devLog: () =>
        logger.info(`[WHATSAPP:DEV] To: ${phone} | ${params.devText}`),
    });
    return r.ok
      ? { ok: true, id: r.providerId, channel: "WHATSAPP" }
      : fallBack(r.error);
  }

  try {
    const id = await post({ to: phone, ...params.message });
    if (log) {
      await prisma.notificationLog
        .update({
          where: { id: log.id },
          data: { status: "SENT", providerId: id },
        })
        .catch(() => undefined);
    }
    return { ok: true, id, channel: "WHATSAPP" };
  } catch (err: any) {
    logger.error(
      { err: err.message, template: params.template },
      "WhatsApp send failed",
    );
    if (log) {
      await prisma.notificationLog
        .update({
          where: { id: log.id },
          data: { status: "FAILED", error: err.message },
        })
        .catch(() => undefined);
    }
    return fallBack(err.message);
  }
};

const sendTemplate = (
  to: string,
  name: WhatsAppTemplate,
  params: string[],
  opts: { companyId?: string; logTemplate: string; smsFallback?: string },
) => {
  const values = params.map(templateParam);
  return send({
    to,
    template: opts.logTemplate,
    companyId: opts.companyId,
    smsFallback: opts.smsFallback,
    devText: WHATSAPP_TEMPLATES[name].replace(
      /\{\{(\d+)\}\}/g,
      (_, n) => values[Number(n) - 1] ?? "",
    ),
    message: {
      type: "template",
      template: {
        name,
        language: { code: config.WHATSAPP_TEMPLATE_LANG },
        components: [
          {
            type: "body",
            parameters: values.map((text) => ({ type: "text", text })),
          },
        ],
      },
    },
  });
};

export const whatsappService = {
  isConfigured,

  /**
   * Free-form text. Meta only delivers it inside the 24-hour window after the
   * customer last messaged us, so use it for inbox replies only.
   */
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
      devText: body,
      message: { type: "text", text: { body } },
    }),

  /** Free-form reply inside the 24-hour window the customer's STOP/START opened. */
  sendOptOutConfirmation: (phone: string, body: string, companyId: string) =>
    send({
      to: phone,
      template: "opt_out_confirmation",
      companyId,
      devText: body,
      message: { type: "text", text: { body } },
      ignoreOptOut: true,
    }),

  /** Any business-initiated message: the generic update template, SMS if WhatsApp fails. */
  sendUpdate: (
    phone: string,
    opts: {
      companyName: string;
      body: string;
      companyId?: string;
      template: string;
      smsFallback?: boolean;
    },
  ) =>
    sendTemplate(phone, "fieldio_update", [opts.companyName, opts.body], {
      companyId: opts.companyId,
      logTemplate: opts.template,
      smsFallback: opts.smsFallback === false ? undefined : opts.body,
    }),

  sendJobEnRoute: (
    phone: string,
    opts: {
      techName: string;
      companyName: string;
      trackingUrl?: string;
      eta?: string;
      companyId?: string;
    },
  ) => {
    const extra =
      [
        opts.eta ? `ETA about ${opts.eta}.` : "",
        opts.trackingUrl ? `Track live: ${opts.trackingUrl}` : "",
      ]
        .filter(Boolean)
        .join(" ") || "See you soon.";
    return sendTemplate(
      phone,
      "fieldio_job_en_route",
      [opts.companyName, opts.techName, extra],
      {
        companyId: opts.companyId,
        logTemplate: "job_en_route",
        smsFallback: buildEnRouteText(opts.techName, opts),
      },
    );
  },

  sendJobStarted: (phone: string, techName: string, companyId?: string) =>
    sendTemplate(phone, "fieldio_job_started", [techName], {
      companyId,
      logTemplate: "job_started",
      smsFallback: `${techName} has arrived and started work on your service request.`,
    }),

  sendJobCompleted: (
    phone: string,
    jobTitle: string,
    companyName: string,
    companyId?: string,
  ) =>
    sendTemplate(phone, "fieldio_job_completed", [jobTitle, companyName], {
      companyId,
      logTemplate: "job_completed",
      smsFallback: `Your job "${jobTitle}" is complete. Thanks for choosing ${companyName}!`,
    }),

  sendInvoice: (
    phone: string,
    opts: {
      invoiceNumber: string;
      total: string;
      payUrl: string;
      companyName: string;
      companyId?: string;
    },
  ) =>
    sendTemplate(
      phone,
      "fieldio_invoice",
      [opts.invoiceNumber, opts.total, opts.companyName, opts.payUrl],
      {
        companyId: opts.companyId,
        logTemplate: "invoice_sent",
        smsFallback: `${opts.companyName}: invoice ${opts.invoiceNumber} for ${opts.total} is ready. View and pay: ${opts.payUrl}`,
      },
    ),

  sendAppointmentReminder: (
    phone: string,
    when: string,
    companyName: string,
    companyId?: string,
  ) =>
    sendTemplate(phone, "fieldio_appointment_reminder", [companyName, when], {
      companyId,
      logTemplate: "appointment_reminder",
      smsFallback: `Reminder: your appointment with ${companyName} is on ${when}.`,
    }),

  sendEstimate: (
    phone: string,
    opts: {
      total: string;
      viewUrl: string;
      companyName: string;
      companyId?: string;
    },
  ) =>
    sendTemplate(
      phone,
      "fieldio_estimate",
      [opts.companyName, opts.total, opts.viewUrl],
      {
        companyId: opts.companyId,
        logTemplate: "estimate_sent",
        smsFallback: `Your quote from ${opts.companyName} for ${opts.total} is ready. Approve or decline here: ${opts.viewUrl}`,
      },
    ),

  sendReviewRequest: (
    phone: string,
    companyName: string,
    reviewUrl: string,
    companyId?: string,
  ) =>
    sendTemplate(phone, "fieldio_review_request", [companyName, reviewUrl], {
      companyId,
      logTemplate: "review_request",
      // Review asks also go by email; not worth an SMS if WhatsApp fails.
    }),
};
