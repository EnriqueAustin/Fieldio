import { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { changeRequestSchema, declineBodySchema } from "../estimates/quote-tracking";
import { z } from "zod";
import { AppError } from "../../middleware/error";
import { portalService } from "./portal.service";

// A phone-drawn signature is 20-60 KB as base64; the cap leaves room for a large tablet canvas.
const MAX_SIGNATURE_CHARS = 300_000;
const SIGNATURE_DATA_URL =
  /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

const signatureUrlSchema = z
  .string()
  .min(1)
  .max(MAX_SIGNATURE_CHARS)
  .refine((url) => SIGNATURE_DATA_URL.test(url), {
    message: "Signature must be a PNG or JPEG image",
  });

export const portalController = {
  // --- Public (no auth) ---
  getDashboard: async (req: Request, res: Response) => {
    try {
      const data = await portalService.getPortalDashboard(req.params.token);
      res.status(StatusCodes.OK).json({ status: "success", data });
    } catch (err) {
      // An expired link still tells the customer who to contact for a new one.
      if (err instanceof AppError && err.statusCode === StatusCodes.GONE) {
        const company = await portalService.contactForToken(req.params.token);
        return void res
          .status(StatusCodes.GONE)
          .json({ status: "error", message: err.message, company });
      }
      throw err;
    }
  },

  getJobDetail: async (req: Request, res: Response) => {
    const job = await portalService.getPortalJobDetail(
      req.params.token,
      req.params.jobId,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { job } });
  },

  payDeposit: async (req: Request, res: Response) => {
    const gateway = z.enum(["payfast", "card"]).parse(req.params.gateway);
    const session = await portalService.payDeposit(
      req.params.token,
      req.params.estimateId,
      gateway,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { session } });
  },

  approveEstimate: async (req: Request, res: Response) => {
    const body = z
      .object({
        signerName: z.string().min(1).max(200),
        signatureUrl: signatureUrlSchema,
        revision: z.string().max(64).optional(),
      })
      .parse(req.body);

    const estimate = await portalService.approveEstimateViaPortal(
      req.params.token,
      req.params.estimateId,
      body.signerName,
      body.signatureUrl,
      body.revision,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { estimate } });
  },

  declineEstimate: async (req: Request, res: Response) => {
    const why = declineBodySchema.parse(req.body ?? {});
    const estimate = await portalService.declineEstimateViaPortal(
      req.params.token,
      req.params.estimateId,
      why,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { estimate } });
  },

  requestQuoteChanges: async (req: Request, res: Response) => {
    const { note } = changeRequestSchema.parse(req.body);
    const estimate = await portalService.requestQuoteChanges(
      req.params.token,
      req.params.estimateId,
      note,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { estimate } });
  },

  quotePdf: async (req: Request, res: Response) => {
    const { buffer, quoteNumber } = await portalService.quotePdf(
      req.params.token,
      req.params.estimateId,
    );
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${quoteNumber}.pdf"`,
    );
    res.status(StatusCodes.OK).send(buffer);
  },

  requestFinancing: async (req: Request, res: Response) => {
    const body = z
      .object({ financingOptionId: z.string().min(1) })
      .parse(req.body);
    const application = await portalService.requestFinancing(
      req.params.token,
      req.params.estimateId,
      body.financingOptionId,
    );
    res
      .status(StatusCodes.OK)
      .json({ status: "success", data: { application } });
  },

  getRescheduleOptions: async (req: Request, res: Response) => {
    const data = await portalService.getRescheduleOptions(
      req.params.token,
      req.params.jobId,
    );
    res.status(StatusCodes.OK).json({ status: "success", data });
  },

  rescheduleJob: async (req: Request, res: Response) => {
    const body = z.object({ start: z.string().datetime() }).parse(req.body);
    const job = await portalService.rescheduleJob(
      req.params.token,
      req.params.jobId,
      new Date(body.start),
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { job } });
  },

  setMessaging: async (req: Request, res: Response) => {
    const { optOut } = z.object({ optOut: z.boolean() }).strict().parse(req.body);
    const messaging = await portalService.setMessagingOptOut(req.params.token, optOut);
    res.status(StatusCodes.OK).json({ status: "success", data: { messaging } });
  },

  // --- Authenticated (office staff generates portal link) ---
  generateLink: async (req: Request, res: Response) => {
    const result = await portalService.generatePortalLink(
      req.params.customerId,
      req.user!.companyId,
    );
    res.status(StatusCodes.CREATED).json({ status: "success", data: result });
  },

  revokeLinks: async (req: Request, res: Response) => {
    const result = await portalService.revokePortalLinks(
      req.params.customerId,
      req.user!.companyId,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: result });
  },
};
