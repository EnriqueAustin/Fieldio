import { Router } from "express";
import { customerController } from "../modules/customers/customers.controller";
import { propertyController } from "../modules/properties/properties.controller";
import { requireUser, restrictTo } from "../middleware/auth";
import { catchAsync } from "../utils/catchAsync";

export const customerRouter = Router();

customerRouter.use(requireUser);
// The CRM carries job invoice totals and lifetime value. Technicians get the
// customer details they need embedded in their own assigned jobs instead.
customerRouter.use(
  restrictTo("ADMIN", "OFFICE", "DISPATCHER", "CSR", "SALES", "ACCOUNTANT"),
);

customerRouter.get("/", catchAsync(customerController.getAll));
customerRouter.post(
  "/",
  restrictTo("ADMIN", "OFFICE", "DISPATCHER", "CSR"),
  catchAsync(customerController.create),
);
// A POST so names, numbers and emails stay out of URLs and logs.
customerRouter.post(
  "/duplicates",
  restrictTo("ADMIN", "OFFICE", "DISPATCHER", "CSR"),
  catchAsync(customerController.findDuplicates),
);
customerRouter.post(
  "/import",
  restrictTo("ADMIN", "OFFICE"),
  catchAsync(customerController.bulkImport),
);
customerRouter.get(
  "/:id/export",
  restrictTo("ADMIN", "OFFICE"),
  catchAsync(customerController.exportData),
);
customerRouter.get("/:id", catchAsync(customerController.getOne));
customerRouter.patch(
  "/:id",
  restrictTo("ADMIN", "OFFICE", "DISPATCHER"),
  catchAsync(customerController.update),
);
customerRouter.delete(
  "/:id",
  restrictTo("ADMIN", "OFFICE"),
  catchAsync(customerController.softDelete),
);

// Nested Property Routes
customerRouter.post(
  "/:customerId/properties",
  restrictTo("ADMIN", "OFFICE", "DISPATCHER"),
  catchAsync(propertyController.create),
);
customerRouter.patch(
  "/:customerId/properties/:propertyId",
  restrictTo("ADMIN", "OFFICE", "DISPATCHER", "CSR"),
  catchAsync(propertyController.update),
);
customerRouter.delete(
  "/:customerId/properties/:propertyId",
  restrictTo("ADMIN", "OFFICE"),
  catchAsync(propertyController.delete),
);
customerRouter.post(
  "/:customerId/properties/:propertyId/assets",
  restrictTo("ADMIN", "OFFICE", "DISPATCHER"),
  catchAsync(propertyController.createAsset),
);
