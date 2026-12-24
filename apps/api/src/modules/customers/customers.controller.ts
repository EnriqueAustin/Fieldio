import { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { customerService } from "./customers.service";

export const customerController = {
  getAll: async (req: Request, res: Response) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const search = req.query.search as string;
    const branchId = req.query.branchId as string | undefined;
    const owing = req.query.owing === "true";
    const includeArchived = req.query.includeArchived === "true";
    const result = await customerService.findAll(
      req.user!.companyId,
      page,
      limit,
      search,
      branchId,
      owing,
      includeArchived,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: result });
  },

  getOne: async (req: Request, res: Response) => {
    const customer = await customerService.findOne(
      req.params.id,
      req.user!.companyId,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { customer } });
  },

  findDuplicates: async (req: Request, res: Response) => {
    const customers = await customerService.findDuplicates(req.user!.companyId, req.body);
    res.status(StatusCodes.OK).json({ status: "success", data: { customers } });
  },

  create: async (req: Request, res: Response) => {
    const customer = await customerService.create(
      req.user!.companyId,
      req.body,
    );
    res
      .status(StatusCodes.CREATED)
      .json({ status: "success", data: { customer } });
  },

  update: async (req: Request, res: Response) => {
    const customer = await customerService.update(
      req.params.id,
      req.user!.companyId,
      req.body,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { customer } });
  },

  softDelete: async (req: Request, res: Response) => {
    await customerService.softDelete(req.params.id, req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: "success" });
  },

  exportData: async (req: Request, res: Response) => {
    const data = await customerService.exportData(
      req.params.id,
      req.user!.companyId,
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="customer-${req.params.id}-export.json"`,
    );
    res
      .type("application/json")
      .status(StatusCodes.OK)
      .send(JSON.stringify(data, null, 2));
  },

  bulkImport: async (req: Request, res: Response) => {
    const result = await customerService.bulkImport(
      req.user!.companyId,
      req.body,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: result });
  },
};
