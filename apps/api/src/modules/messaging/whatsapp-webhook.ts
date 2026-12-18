import crypto from "crypto";
import type { Request, Response } from "express";
import { prisma } from "@fieldio/database";
import { config } from "../../config/env";
import { logger } from "../../utils/logger";
import { smsService } from "../../services/notifications/sms.service";
import { whatsappService } from "../../services/notifications/whatsapp.service";
import { parseOptKeyword } from "../../services/notifications/opt-out";
import { resolveCompanyForInboundNumber } from "./twilio-webhook";
import { applyOptKeyword } from "./opt-out-keywords";

/** Meta's subscription handshake: echo the challenge when the verify token matches. */
export const whatsappWebhookVerify = (req: Request, res: Response) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  if (
    mode === "subscribe" &&
    config.WHATSAPP_VERIFY_TOKEN &&
    token === config.WHATSAPP_VERIFY_TOKEN
  ) {
    res.status(200).send(String(req.query["hub.challenge"] ?? ""));
    return;
  }
  res.sendStatus(403);
};

export const validSignature = (
  raw: Buffer,
  header: string | undefined,
  secret: string,
) => {
  if (!header?.startsWith("sha256=")) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(raw)
    .digest("hex");
  const given = header.slice(7);
  return (
    given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))
  );
};

type InboundMessage = {
  from?: string;
  type?: string;
  text?: { body?: string };
};

type Status = {
  id?: string;
  status?: string;
  errors?: Array<{ code?: number; title?: string; message?: string }>;
};

/**
 * Delivery reports. A template that fails after Meta accepted it (unreachable
 * number, template paused…) is re-sent once by SMS using the text stored on the log.
 */
export const whatsappWebhookReceive = async (req: Request, res: Response) => {
  const raw = req.body as Buffer;
  if (
    !config.WHATSAPP_APP_SECRET ||
    !Buffer.isBuffer(raw) ||
    !validSignature(
      raw,
      req.header("x-hub-signature-256"),
      config.WHATSAPP_APP_SECRET,
    )
  ) {
    res.sendStatus(401);
    return;
  }
  // Acknowledge first: Meta retries anything slower than a few seconds.
  res.sendStatus(200);

  let body: any;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return;
  }
  const statuses: Status[] = (body?.entry ?? []).flatMap((e: any) =>
    (e?.changes ?? []).flatMap((c: any) => c?.value?.statuses ?? []),
  );
  for (const s of statuses) {
    if (!s.id) continue;
    try {
      await handleStatus(s);
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err), wamid: s.id },
        "WhatsApp status handling failed",
      );
    }
  }

  const inbound: Array<{ message: InboundMessage; to: BusinessNumber }> = (
    body?.entry ?? []
  ).flatMap((e: any) =>
    (e?.changes ?? []).flatMap((c: any) =>
      (c?.value?.messages ?? []).map((message: InboundMessage) => ({
        message,
        to: {
          display: c?.value?.metadata?.display_phone_number,
          phoneNumberId: c?.value?.metadata?.phone_number_id,
        },
      })),
    ),
  );
  for (const { message, to } of inbound) {
    try {
      await handleInboundOptKeyword(message, to);
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        "WhatsApp opt-out handling failed",
      );
    }
  }
};

type BusinessNumber = { display?: string; phoneNumberId?: string };

/**
 * STOP/START sent to a business number on WhatsApp. Other inbound text is not
 * handled here. Every tenant sends from the platform's WHATSAPP_PHONE_NUMBER_ID,
 * so a STOP to it applies across companies and ignores tenant-entered numbers.
 */
export async function handleInboundOptKeyword(
  message: InboundMessage,
  businessNumber: BusinessNumber,
) {
  const text = message.type === "text" ? message.text?.body : undefined;
  if (!message.from || !parseOptKeyword(text)) return;
  const platform =
    !!config.WHATSAPP_PHONE_NUMBER_ID &&
    businessNumber.phoneNumberId === config.WHATSAPP_PHONE_NUMBER_ID;
  const companyId = platform
    ? null
    : await resolveCompanyForInboundNumber(businessNumber.display);
  if (!platform && !companyId) {
    logger.warn("WhatsApp opt-out dropped: no company owns the business number");
    return;
  }
  const result = await applyOptKeyword({ companyId, phone: message.from, body: text });
  if (result?.confirmation) {
    await whatsappService.sendOptOutConfirmation(
      message.from,
      result.confirmation,
      result.companyIds[0],
    );
  }
}

export async function handleStatus(s: Status) {
  const log = await prisma.notificationLog.findFirst({
    where: { providerId: s.id!, channel: "WHATSAPP" },
  });
  if (!log) return;
  if (s.status === "delivered" || s.status === "read") {
    if (log.status !== "DELIVERED") {
      await prisma.notificationLog.update({
        where: { id: log.id },
        data: { status: "DELIVERED" },
      });
    }
    return;
  }
  if (s.status !== "failed" || log.status === "FAILED") return;

  const reason =
    s.errors
      ?.map((e) => `${e.code ?? ""} ${e.title ?? e.message ?? ""}`.trim())
      .join("; ") || "failed";
  // Claim the log so a retried webhook can't send the SMS twice.
  const claimed = await prisma.notificationLog.updateMany({
    where: { id: log.id, status: { not: "FAILED" } },
    data: { status: "FAILED", error: reason },
  });
  if (claimed.count === 0) return;

  const fallback = (log.payload as { smsFallback?: string } | null)
    ?.smsFallback;
  if (fallback) {
    await smsService.sendText(
      log.toAddress,
      fallback,
      log.companyId || undefined,
      `${log.template}_sms_fallback`,
    );
  }
}
