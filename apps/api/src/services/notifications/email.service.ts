import { Resend } from "resend";
import { prisma } from "@fieldio/database";
import { config } from "../../config/env";
import { logger } from "../../utils/logger";
import { handleUnconfiguredProvider } from "./provider-stub";

let resendClient: Resend | null = null;

const getResend = (): Resend | null => {
  if (!config.RESEND_API_KEY) return null;
  if (!resendClient) resendClient = new Resend(config.RESEND_API_KEY);
  return resendClient;
};

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

const send = async (params: {
  to: string;
  subject: string;
  html: string;
  template: string;
  companyId?: string;
  payload?: Record<string, unknown>;
  attachments?: EmailAttachment[];
}) => {
  const log = await prisma.notificationLog
    .create({
      data: {
        companyId: params.companyId ?? "",
        channel: "EMAIL",
        toAddress: params.to,
        template: params.template,
        payload: params.payload as any,
        status: "QUEUED",
      },
    })
    .catch(() => null);

  const client = getResend();
  if (!client) {
    return handleUnconfiguredProvider({
      logId: log?.id,
      channel: "EMAIL",
      missing: "RESEND_API_KEY",
      // Never log the body: it can hold password-reset links and pay links.
      devLog: () =>
        logger.info(
          `[EMAIL:DEV] To: ${params.to} | Subject: ${params.subject}`,
        ),
    });
  }

  try {
    const result = await client.emails.send({
      from: config.EMAIL_FROM,
      to: params.to,
      subject: params.subject,
      html: params.html,
      ...(params.attachments?.length
        ? {
            attachments: params.attachments.map((a) => ({
              filename: a.filename,
              content: a.content,
              ...(a.contentType ? { content_type: a.contentType } : {}),
            })),
          }
        : {}),
    });
    // Resend reports a refused email in the result instead of throwing.
    if (result.error) throw new Error(result.error.message);
    if (log) {
      await prisma.notificationLog
        .update({
          where: { id: log.id },
          data: { status: "SENT", providerId: result.data?.id ?? null },
        })
        .catch(() => undefined);
    }
    return { ok: true, id: result.data?.id };
  } catch (err: any) {
    logger.error({ err: err.message }, "Email send failed");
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

/** The product bills in South African rand; never render amounts as dollars. */
const money = (value: number | string) =>
  new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" })
    .format(Number(value || 0))
    .replace(/[\u00a0\u202f]/g, " ");

const escapeHtml = (str: string): string =>
  str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const wrap = (title: string, body: string, companyName?: string) => `
<!doctype html><html><body style="font-family: -apple-system, system-ui, sans-serif; background:#f6f7f9; padding:24px;">
  <div style="max-width:560px; margin:0 auto; background:#fff; border-radius:12px; padding:32px; box-shadow:0 1px 3px rgba(0,0,0,.05);">
    ${companyName ? `<p style="font-size:14px; font-weight:600; color:#111827; margin:0 0 8px;">${escapeHtml(companyName)}</p>` : ""}
    <h1 style="font-size:20px; margin:0 0 16px;">${escapeHtml(title)}</h1>
    <div style="color:#374151; line-height:1.6;">${body}</div>
    <hr style="border:none; border-top:1px solid #e5e7eb; margin:24px 0;" />
    <p style="color:#9ca3af; font-size:12px;">${companyName ? `Sent by ${escapeHtml(companyName)} via Fieldio` : "Sent via Fieldio"}</p>
  </div>
</body></html>`;

const payButton = (url: string, label: string) =>
  `<p><a href="${escapeHtml(url)}" style="display:inline-block; background:#111827; color:#fff; padding:12px 20px; border-radius:8px; text-decoration:none;">${escapeHtml(label)}</a></p>`;

/** An email from Fieldio itself to a company's owner. */
export interface OwnerMessage {
  subject: string;
  title: string;
  paragraphs: { label?: string; text: string }[][];
  button?: { label: string; path: string };
  footnote?: string;
}

const ownerMessageHtml = (message: OwnerMessage) =>
  [
    ...message.paragraphs.map(
      (lines) =>
        `<p>${lines.map((l) => `${l.label ? `<strong>${escapeHtml(l.label)}</strong> ` : ""}${escapeHtml(l.text)}`).join("<br />")}</p>`,
    ),
    message.button
      ? payButton(`${config.WEB_URL}${message.button.path}`, message.button.label)
      : "",
    message.footnote
      ? `<p style="color:#6b7280; font-size:13px;">${escapeHtml(message.footnote)}</p>`
      : "",
  ].join("");

export const emailService = {
  sendToOwner: (
    to: string,
    message: OwnerMessage,
    template: string,
    companyId: string,
  ) =>
    send({
      to,
      subject: message.subject,
      template,
      companyId,
      html: wrap(message.title, ownerMessageHtml(message)),
    }),

  sendRaw: (
    to: string,
    subject: string,
    body: string,
    companyId?: string,
    companyName?: string,
    template = "raw",
    attachments?: EmailAttachment[],
  ) =>
    send({
      attachments,
      to,
      subject,
      template,
      companyId,
      html: wrap(
        subject,
        `<pre style="font-family: inherit; white-space: pre-wrap; margin:0;">${escapeHtml(body)}</pre>`,
        companyName,
      ),
    }),

  /** sendRaw with file attachments (e.g. certificate PDFs). Only names/sizes are logged. */
  sendRawWithAttachments: (
    to: string,
    subject: string,
    body: string,
    attachments: EmailAttachment[],
    companyId?: string,
  ) =>
    send({
      to,
      subject,
      template: "raw",
      companyId,
      payload: {
        attachments: attachments.map((a) => ({
          filename: a.filename,
          bytes: a.content.length,
        })),
      },
      attachments,
      html: wrap(
        subject,
        `<pre style="font-family: inherit; white-space: pre-wrap; margin:0;">${escapeHtml(body)}</pre>`,
      ),
    }),

  sendWelcomeEmail: (email: string, name: string, companyId?: string) =>
    send({
      to: email,
      subject: "Welcome to Fieldio",
      template: "welcome",
      companyId,
      html: wrap(
        "Welcome to Fieldio",
        `<p>Hi ${escapeHtml(name)},</p><p>Your account is ready.</p>`,
      ),
    }),

  sendPasswordReset: (
    email: string,
    name: string,
    token: string,
    companyId?: string,
  ) => {
    const link = `${config.WEB_URL}/reset-password?token=${encodeURIComponent(token)}`;
    return send({
      to: email,
      subject: "Reset your Fieldio password",
      template: "password_reset",
      companyId,
      // Deliberately no token in the log payload — the log is readable by
      // anyone with database access and the token is a credential.
      html: wrap(
        "Reset your password",
        `<p>Hi ${escapeHtml(name)},</p>
                 <p>Use the link below to choose a new password. It expires in one hour.</p>
                 <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f172a;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;">Choose a new password</a></p>
                 <p style="color:#6b7280;font-size:13px;">If you did not ask for this, you can ignore this email — your password stays unchanged.</p>`,
      ),
    });
  },

  sendJobAssigned: (
    email: string,
    jobTitle: string,
    jobId: string,
    companyId?: string,
  ) =>
    send({
      to: email,
      subject: `New job assigned: ${jobTitle}`,
      template: "job_assigned",
      companyId,
      payload: { jobId },
      html: wrap(
        "New job assigned",
        `<p>You have been assigned to <strong>${escapeHtml(jobTitle)}</strong>.</p><p><a href="${escapeHtml(config.WEB_URL)}/jobs/${encodeURIComponent(jobId)}">View job</a></p>`,
      ),
    }),

  sendInvoice: (
    email: string,
    invoice: {
      id: string;
      total: number | string;
      payUrl: string;
      invoiceNumber?: string | null;
      companyName?: string;
      paid?: boolean;
    },
    companyId?: string,
    attachments?: EmailAttachment[],
  ) =>
    send({
      attachments,
      to: email,
      subject: `Invoice ${invoice.invoiceNumber || invoice.id.slice(0, 8)}${invoice.companyName ? ` from ${invoice.companyName}` : ""} — ${invoice.paid ? "paid" : money(invoice.total)}`,
      template: "invoice_sent",
      companyId,
      payload: { invoiceId: invoice.id },
      html: wrap(
        invoice.invoiceNumber
          ? `Invoice ${invoice.invoiceNumber} is ready`
          : "Your invoice is ready",
        invoice.paid
          ? `<p>This invoice is paid in full, thank you.</p>${payButton(invoice.payUrl, "View invoice")}`
          : `<p>Total due: <strong>${money(invoice.total)}</strong></p>${payButton(invoice.payUrl, "View & pay invoice")}`,
        invoice.companyName,
      ),
    }),

  sendInvoiceReminder: (
    email: string,
    invoice: {
      id: string;
      invoiceNumber: string;
      balance: number | string;
      dueText: string;
      payUrl: string;
      companyName: string;
      customerName: string;
    },
    companyId?: string,
  ) =>
    send({
      to: email,
      subject: `Reminder: invoice ${invoice.invoiceNumber} from ${invoice.companyName} is ${invoice.dueText}`,
      template: "invoice_reminder",
      companyId,
      payload: { invoiceId: invoice.id },
      html: wrap(
        `Invoice ${invoice.invoiceNumber} is ${invoice.dueText}`,
        `<p>Hi ${escapeHtml(invoice.customerName)},</p>
         <p>This is a reminder that <strong>${money(invoice.balance)}</strong> is still outstanding on invoice ${escapeHtml(invoice.invoiceNumber)}. If you have already paid, please ignore this message or reply with your proof of payment.</p>
         ${payButton(invoice.payUrl, "View & pay invoice")}`,
        invoice.companyName,
      ),
    }),

  sendPaymentReceipt: (
    email: string,
    invoice: {
      id: string;
      amount: number | string;
      invoiceNumber?: string | null;
      balance?: number | string;
      companyName?: string;
    },
    companyId?: string,
  ) =>
    send({
      to: email,
      subject: `Payment received${invoice.invoiceNumber ? ` for invoice ${invoice.invoiceNumber}` : ""} — thank you`,
      template: "payment_receipt",
      companyId,
      payload: { invoiceId: invoice.id },
      html: wrap(
        "Payment received",
        `<p>We received your payment of <strong>${money(invoice.amount)}</strong>${invoice.invoiceNumber ? ` for invoice ${escapeHtml(invoice.invoiceNumber)}` : ""}. Thank you!</p>
         ${invoice.balance != null ? `<p>${Number(invoice.balance) > 0 ? `Balance still due: <strong>${money(invoice.balance)}</strong>` : "This invoice is now paid in full."}</p>` : ""}`,
        invoice.companyName,
      ),
    }),

  sendEstimate: (
    email: string,
    estimate: {
      id: string;
      total: number | string;
      viewUrl: string;
      companyName?: string;
      quoteNumber?: string | null;
    },
    companyId?: string,
  ) =>
    send({
      to: email,
      subject: `Your quote${estimate.quoteNumber ? ` ${estimate.quoteNumber}` : ""}${estimate.companyName ? ` from ${estimate.companyName}` : ""} is ready`,
      template: "estimate_sent",
      companyId,
      payload: { estimateId: estimate.id },
      html: wrap(
        "Your quote is ready",
        `<p>Total: <strong>${money(estimate.total)}</strong></p>${payButton(estimate.viewUrl, "View & approve quote")}`,
        estimate.companyName,
      ),
    }),

  sendReviewRequest: (
    email: string,
    companyName: string,
    reviewUrl: string,
    companyId?: string,
  ) =>
    send({
      to: email,
      subject: `How was your experience with ${companyName}?`,
      template: "review_request",
      companyId,
      html: wrap(
        "We value your feedback",
        `<p>Thank you for choosing <strong>${escapeHtml(companyName)}</strong>. We hope everything went well!</p>
                 <p>If you have a moment, we'd really appreciate a review:</p>
                 <p><a href="${escapeHtml(reviewUrl)}" style="display:inline-block; background:#111827; color:#fff; padding:12px 20px; border-radius:8px; text-decoration:none;">Leave a review</a></p>
                 <p style="color:#6b7280; font-size:14px;">Your feedback helps us improve and helps others find quality service.</p>`,
      ),
    }),
};
