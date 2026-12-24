import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express, { type Express } from "express";

vi.mock("@fieldio/database", async () => {
  const { fakePrisma } = await import("./helpers/db");
  return { prisma: fakePrisma };
});

vi.mock("../src/services/socket.service", () => ({
  socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() },
}));

vi.mock("../src/services/notifications/notification.service", () => ({
  notificationService: {
    notifyCustomer: vi.fn(),
    notifyUser: vi.fn(),
    notify: vi.fn(),
  },
}));

import { fakePrisma } from "./helpers/db";
import { authHeader } from "./helpers/app";
import { deserializeUser } from "../src/middleware/auth";
import { errorHandler } from "../src/middleware/error";
import { jobRouter } from "../src/routes/jobs";
import { paymentsRouter } from "../src/routes/payments";
import { analyticsRouter } from "../src/routes/analytics";
import { buildInvoiceMoney, resyncDraftInTx } from "../src/modules/invoices/invoices.service";

const app: Express = (() => {
  const a = express();
  a.use(express.json());
  a.use(deserializeUser);
  a.use("/jobs", jobRouter);
  a.use("/payments", paymentsRouter);
  a.use("/analytics", analyticsRouter);
  a.use(errorHandler);
  return a;
})();

const COMPANY = "company_1";
const BONGANI = "user_bongani";
const LERATO = "user_lerato";
const VAN = "van_1";
const JOB = "11111111-1111-4111-8111-111111111111";

const tech = (userId: string) => authHeader({ role: "TECHNICIAN", userId });
const admin = authHeader({ role: "ADMIN" });

const bongani = {
  id: BONGANI,
  email: "bongani@example.test",
  firstName: "Bongani",
  lastName: "Zulu",
};
const lerato = {
  id: LERATO,
  email: "lerato@example.test",
  firstName: "Lerato",
  lastName: "Mokoena",
};

const seedVanJob = (over: Record<string, unknown> = {}) => {
  fakePrisma.job.seed([
    {
      id: JOB,
      companyId: COMPANY,
      techId: null,
      vanId: VAN,
      status: "ON_SITE",
      title: "Burst pipe",
      customerId: "cust_1",
      customer: { id: "cust_1", name: "Thandi Nkosi" },
      property: null,
      invoice: null,
      lineItems: [{ id: "li_1", name: "Repair", quantity: 1, unitPrice: 1000, total: 1000 }],
      company: { id: COMPANY, name: "Mthembu Plumbing", settings: { billing: { taxNumber: "4123456789", taxRate: 15, taxLabel: "VAT" } } },
      ...over,
    },
  ]);
  fakePrisma.vanMember.seed([
    {
      id: "vm1",
      vanId: VAN,
      userId: BONGANI,
      van: { id: VAN, companyId: COMPANY },
    },
    {
      id: "vm2",
      vanId: VAN,
      userId: LERATO,
      van: { id: VAN, companyId: COMPANY },
    },
  ]);
};

beforeEach(() => {
  fakePrisma.$reset();
});

describe("cost data never reaches dispatch through the job page", () => {
  beforeEach(() => {
    fakePrisma.job.seed([
      {
        id: "job_d",
        companyId: COMPANY,
        customerId: "cust_1",
        status: "COMPLETED",
        title: "Geyser",
        techId: "tech_1",
        vanId: null,
        lineItems: [
          {
            id: "li_1",
            name: "Geyser",
            quantity: 1,
            unitPrice: 6000,
            total: 6000,
            unitCost: 4111,
            type: "MATERIAL",
          },
        ],
        invoice: {
          id: "inv_d",
          status: "SENT",
          subtotal: 6000,
          total: 6900,
          balance: 6900,
          items: [
            {
              id: "li_1",
              name: "Geyser",
              quantity: 1,
              unitPrice: 6000,
              total: 6000,
              unitCost: 4111,
              type: "MATERIAL",
            },
          ],
        },
        expenses: [
          {
            id: "exp_1",
            description: "Fittings",
            amount: 345.67,
            receiptUrl: null,
          },
        ],
        photos: [],
        signatures: [],
        checklist: [],
        purchaseOrders: [],
      },
    ]);
  });

  it.each(["DISPATCHER", "CSR"] as const)(
    "strips invoice item costs and expenses for %s",
    async (role) => {
      const res = await request(app)
        .get("/jobs/job_d")
        .set("Authorization", authHeader({ role }));
      expect(res.status).toBe(200);
      const job = res.body.data.job;
      expect(job.invoice.items[0].unitPrice).toBe(6000);
      expect(job.invoice.items[0]).not.toHaveProperty("unitCost");
      expect(job.expenses).toEqual([]);
      expect(job.expenseCount).toBe(1);
      const body = JSON.stringify(res.body);
      for (const cost of ["4111", "345.67"]) expect(body).not.toContain(cost);
    },
  );

  it("keeps expenses for the owner", async () => {
    const res = await request(app)
      .get("/jobs/job_d")
      .set("Authorization", admin);
    expect(res.status).toBe(200);
    expect(res.body.data.job.expenses[0].amount).toBe(345.67);
  });

  it("new invoices no longer snapshot the cost price", () => {
    const money = buildInvoiceMoney(
      [
        {
          id: "li_1",
          name: "Geyser",
          quantity: 1,
          unitPrice: 6000,
          total: 6000,
          unitCost: 4111,
          type: "MATERIAL",
        },
      ],
      { taxNumber: null, taxRate: 15, taxLabel: "VAT" },
    );
    expect(money.items).toEqual([
      {
        id: "li_1",
        name: "Geyser",
        quantity: 1,
        unitPrice: 6000,
        total: 6000,
        type: "MATERIAL",
      },
    ]);
    expect(money.subtotal).toBe(6000);
  });
});

describe("field payment checks the balance inside the payment transaction", () => {
  const seedInvoice = (over: Record<string, unknown> = {}) =>
    fakePrisma.invoice.seed([
      {
        id: "inv_1",
        companyId: COMPANY,
        jobId: JOB,
        invoiceNumber: "INV-1",
        status: "SENT",
        total: 1150,
        subtotal: 1000,
        tax: 150,
        balance: 1150,
        ...over,
      },
    ]);
  const pay = (userId: string, body: Record<string, unknown>) =>
    request(app)
      .post(`/payments/jobs/${JOB}/field-payment`)
      .set("Authorization", tech(userId))
      .send(body);

  it("leaves a DRAFT invoice as DRAFT when the amount is refused, without hinting at the balance", async () => {
    seedVanJob();
    seedInvoice({ status: "DRAFT" });
    const res = await pay(BONGANI, { method: "EFT", amount: 2000 });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(
      "That amount can't be recorded — ask the office",
    );
    const invoice = await fakePrisma.invoice.findFirst({
      where: { id: "inv_1" },
    });
    expect(invoice.status).toBe("DRAFT");
    expect(fakePrisma.payment.rows).toHaveLength(0);
  });

  it("takes a full payment on a DRAFT invoice, which stays a draft until the office sends it", async () => {
    seedVanJob();
    seedInvoice({ status: "DRAFT" });
    const res = await pay(BONGANI, { method: "CASH" });
    expect(res.status).toBe(201);
    const invoice = await fakePrisma.invoice.findFirst({
      where: { id: "inv_1" },
    });
    expect(invoice).toMatchObject({ status: "DRAFT", balance: 0 });
    expect(Number(fakePrisma.payment.rows[0].amount)).toBe(1150);
  });

  it("refuses a second full payment instead of recording an overpayment", async () => {
    seedVanJob();
    seedInvoice();
    expect((await pay(BONGANI, { method: "CASH" })).status).toBe(201);
    const second = await pay(LERATO, { method: "CASH" });
    expect(second.status).toBe(409);
    expect(fakePrisma.payment.rows).toHaveLength(1);
    const invoice = await fakePrisma.invoice.findFirst({
      where: { id: "inv_1" },
    });
    expect(Number(invoice.balance)).toBe(0);
  });

  it("lets only one of two simultaneous full-balance taps through", async () => {
    seedVanJob();
    seedInvoice();
    const results = await Promise.all([
      pay(BONGANI, { method: "CASH" }),
      pay(LERATO, { method: "CASH" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const invoice = await fakePrisma.invoice.findFirst({
      where: { id: "inv_1" },
    });
    expect(Number(invoice.balance)).toBe(0);
    expect(invoice.status).toBe("PAID");
  });

  const addJobLine = () =>
    fakePrisma.job.rows[0].lineItems.push({ id: "li_2", name: "Geyser valve", quantity: 1, unitPrice: 500, total: 500 });

  it("pays the job's current total when items were added after the draft", async () => {
    seedVanJob();
    seedInvoice({ status: "DRAFT" });
    addJobLine();
    const res = await pay(BONGANI, { method: "CASH" });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ recorded: true, settled: true });
    expect(fakePrisma.payment.rows).toHaveLength(1);
    expect(Number(fakePrisma.payment.rows[0].amount)).toBe(1725);
    const invoice = fakePrisma.invoice.rows[0];
    expect(invoice).toMatchObject({ status: "DRAFT", total: 1725, balance: 0, invoiceNumber: "INV-1" });
    expect(invoice.items).toHaveLength(2);
    expect(
      fakePrisma.auditLog.rows.find((r: any) => r.action === "INVOICE_RESYNCED_FROM_JOB"),
    ).toMatchObject({ userId: BONGANI, metadata: { previousTotal: 1150, newTotal: 1725 } });
  });

  it("two simultaneous taps on a stale draft pay the new total once", async () => {
    seedVanJob();
    seedInvoice({ status: "DRAFT" });
    addJobLine();
    const results = await Promise.all([pay(BONGANI, { method: "CASH" }), pay(LERATO, { method: "CASH" })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(fakePrisma.payment.rows.map((p: any) => Number(p.amount))).toEqual([1725]);
    expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: "DRAFT", balance: 0 });
  });

  it("never rebuilds a draft that was paid after it was read", async () => {
    seedVanJob();
    seedInvoice({ status: "DRAFT" });
    const stale = { ...fakePrisma.invoice.rows[0] };
    addJobLine();
    expect((await pay(BONGANI, { method: "CASH" })).status).toBe(201);
    expect(await resyncDraftInTx(fakePrisma as any, stale as any, LERATO).catch((e) => e.statusCode)).toBe(409);
    fakePrisma.payment.rows = [];
    expect(await resyncDraftInTx(fakePrisma as any, stale as any, LERATO)).toBeNull();
    expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: "DRAFT", balance: 0 });
  });

  it("creates one invoice and one payment when two taps race with no invoice yet", async () => {
    seedVanJob();
    fakePrisma.company.seed([{ id: COMPANY, invoiceSequence: 0 }]);
    const results = await Promise.all([pay(BONGANI, { method: "CASH" }), pay(LERATO, { method: "CASH" })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(fakePrisma.invoice.rows).toHaveLength(1);
    expect(fakePrisma.payment.rows.map((p: any) => Number(p.amount))).toEqual([1150]);
    expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: "DRAFT", balance: 0 });
  });

  it("keeps the money on the job while a new line still needs an office price", async () => {
    seedVanJob();
    seedInvoice({ status: "DRAFT" });
    fakePrisma.job.rows[0].lineItems.push({ id: "li_np", name: "Odd part", quantity: 1, unitPrice: 0, total: 0 });
    fakePrisma.auditLog.seed([
      { id: "a1", companyId: COMPANY, entityType: "JOB", entityId: JOB, action: "LINE_ITEM_NEEDS_PRICING", metadata: { lineItemId: "li_np" } },
    ]);
    const res = await pay(BONGANI, { method: "CASH" });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ recorded: true, settled: false, pending: true, pendingReason: "UNPRICED" });
    expect(fakePrisma.sitePayment.rows).toMatchObject([{ jobId: JOB, amount: null, method: "CASH", recordedById: BONGANI }]);
    expect(fakePrisma.payment.rows).toHaveLength(0);
    expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: "DRAFT" });
  });

  it("takes the credited balance when the job has not changed, and refuses when it has", async () => {
    seedVanJob();
    seedInvoice({ status: "DRAFT", balance: 950 });
    fakePrisma.creditNote.seed([{ id: "cn_1", companyId: COMPANY, invoiceId: "inv_1", status: "APPLIED", total: 200 }]);
    addJobLine();
    expect((await pay(BONGANI, { method: "CASH" })).status).toBe(409);
    expect(fakePrisma.payment.rows).toHaveLength(0);
    fakePrisma.job.rows[0].lineItems.pop();
    expect((await pay(BONGANI, { method: "CASH" })).status).toBe(201);
    expect(Number(fakePrisma.payment.rows[0].amount)).toBe(950);
  });
});

describe("timesheets and earnings credit the people who clocked the job", () => {
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 10, h, m));
  const range = { from: "2026-12-01", to: "2026-12-31" };

  const seedReports = () => {
    fakePrisma.job.seed([
      {
        id: "job_crew",
        companyId: COMPANY,
        title: "Crew job",
        status: "COMPLETED",
        vanId: VAN,
        techId: null,
        tech: null,
        actualStart: at(8),
        actualEnd: at(12),
        customer: { name: "Acme" },
        invoice: { subtotal: 900, total: 1035, status: "PAID" },
        lineItems: [],
      },
      {
        id: "job_solo",
        companyId: COMPANY,
        title: "Solo job",
        status: "COMPLETED",
        vanId: null,
        techId: BONGANI,
        tech: bongani,
        actualStart: at(13),
        actualEnd: at(14, 30),
        customer: { name: "Beta" },
        invoice: { subtotal: 300, total: 345, status: "PAID" },
        lineItems: [],
      },
    ]);
    // Lerato has since left the van and a new hire joined; history must not move.
    fakePrisma.vanMember.seed([
      {
        id: "vm_new",
        vanId: VAN,
        userId: "user_new",
        van: { id: VAN, companyId: COMPANY },
        user: {
          id: "user_new",
          email: "new@example.test",
          firstName: "New",
          lastName: "Hire",
        },
      },
    ]);
    fakePrisma.timeEntry.seed([
      {
        id: "t1",
        companyId: COMPANY,
        jobId: "job_crew",
        userId: BONGANI,
        user: bongani,
        startTime: at(8),
        endTime: at(10),
        duration: 7200,
      },
      {
        id: "t2",
        companyId: COMPANY,
        jobId: "job_crew",
        userId: LERATO,
        user: lerato,
        startTime: at(9),
        endTime: at(10),
        duration: 3600,
      },
    ]);
  };

  it("uses each person's own entries, and the assigned tech when nobody clocked", async () => {
    seedReports();
    const res = await request(app)
      .get("/analytics/timesheet")
      .query(range)
      .set("Authorization", admin);
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(
      res.body.data.report.technicians.map((t: any) => [t.tech.id, t]),
    );
    expect(Object.keys(byId).sort()).toEqual([BONGANI, LERATO]);
    expect(byId[LERATO].totalHours).toBe(1);
    expect(byId[LERATO].entries[0].startTime).toBe(at(9).toISOString());
    // 2 h clocked on the crew job + the solo job's 1.5 h span (no entries).
    expect(byId[BONGANI].totalHours).toBe(3.5);
  });

  it("splits crew revenue by clocked time", async () => {
    seedReports();
    const res = await request(app)
      .get("/analytics/tech-earnings")
      .query(range)
      .set("Authorization", admin);
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(
      res.body.data.report.technicians.map((t: any) => [t.tech.id, t]),
    );
    expect(byId["user_new"]).toBeUndefined();
    expect(byId[LERATO].totalRevenue).toBeCloseTo(300);
    expect(byId[BONGANI].totalRevenue).toBeCloseTo(600 + 300);
    expect(res.body.data.report.totals.revenue).toBeCloseTo(1200);
  });
});

describe("tech quantity corrections are recorded and limited to field lines", () => {
  const patch = (itemId: string, quantity: number) =>
    request(app)
      .patch(`/jobs/${JOB}/line-items/${itemId}/quantity`)
      .set("Authorization", tech(BONGANI))
      .send({ quantity });

  it("writes an audit entry and a timeline event with the old and new quantity", async () => {
    seedVanJob();
    fakePrisma.jobLineItem.seed([
      {
        id: "li_mat",
        jobId: JOB,
        name: "15mm elbow",
        quantity: 4,
        unitPrice: 30,
        total: 120,
        type: "MATERIAL",
      },
    ]);
    const res = await patch("li_mat", 6);
    expect(res.status).toBe(200);
    const audit = fakePrisma.auditLog.rows.find(
      (r) => r.action === "JOB_LINE_QUANTITY_CHANGED",
    );
    expect(audit).toMatchObject({
      companyId: COMPANY,
      userId: BONGANI,
      entityId: JOB,
      entityType: "JOB",
    });
    expect(audit!.metadata).toMatchObject({
      lineItemId: "li_mat",
      oldQuantity: 4,
      newQuantity: 6,
    });
    const event = fakePrisma.jobTimelineEvent.rows[0];
    expect(event).toMatchObject({
      jobId: JOB,
      type: "LINE_QUANTITY_CHANGED",
      actorId: BONGANI,
    });
    expect(event.message).toBe("15mm elbow: quantity 4 → 6");
  });

  it("moves van stock with the corrected material quantity, both ways", async () => {
    seedVanJob();
    fakePrisma.inventoryItem.seed([
      { id: "inv_elbow", companyId: COMPANY, vanId: VAN, name: "15mm Elbow", quantity: 20 },
    ]);
    fakePrisma.jobLineItem.seed([
      { id: "li_mat", jobId: JOB, name: "15mm elbow", quantity: 1, unitPrice: 30, total: 30, type: "MATERIAL" },
    ]);
    expect((await patch("li_mat", 6)).status).toBe(200);
    expect(fakePrisma.inventoryItem.rows[0].quantity).toBe(15);
    expect((await patch("li_mat", 4)).status).toBe(200);
    expect(fakePrisma.inventoryItem.rows[0].quantity).toBe(17);
  });

  it("refuses a quantity change on a SERVICE line and leaves it untouched", async () => {
    seedVanJob();
    fakePrisma.jobLineItem.seed([
      {
        id: "li_svc",
        jobId: JOB,
        name: "Call-out",
        quantity: 1,
        unitPrice: 650,
        total: 650,
        type: "SERVICE",
      },
    ]);
    const res = await patch("li_svc", 3);
    expect(res.status).toBe(403);
    const row = await fakePrisma.jobLineItem.findFirst({
      where: { id: "li_svc" },
    });
    expect(row.quantity).toBe(1);
    expect(fakePrisma.auditLog.rows).toHaveLength(0);
  });
});

describe("a VOID invoice takes the job out of margin", () => {
  const seedJobs = () =>
    fakePrisma.job.seed([
      {
        id: "j_ok",
        companyId: COMPANY,
        title: "Kept",
        status: "COMPLETED",
        actualEnd: new Date(),
        customer: { name: "A" },
        tech: null,
        invoice: { status: "PAID" },
        lineItems: [
          { type: "SERVICE", quantity: 1, total: 1000, unitCost: null },
        ],
        expenses: [],
      },
      {
        id: "j_void",
        companyId: COMPANY,
        title: "Voided",
        status: "COMPLETED",
        actualEnd: new Date(),
        customer: { name: "B" },
        tech: null,
        invoice: { status: "VOID" },
        lineItems: [
          { type: "SERVICE", quantity: 1, total: 5000, unitCost: null },
        ],
        expenses: [],
      },
      {
        id: "j_draft",
        companyId: COMPANY,
        title: "Not yet issued",
        status: "COMPLETED",
        actualEnd: new Date(),
        customer: { name: "C" },
        tech: null,
        invoice: { status: "DRAFT" },
        lineItems: [
          { type: "SERVICE", quantity: 1, total: 200, unitCost: null },
        ],
        expenses: [],
      },
    ]);

  it("job costing report leaves the VOID job out and keeps work in progress", async () => {
    seedJobs();
    const res = await request(app)
      .get("/analytics/job-costing")
      .set("Authorization", admin);
    expect(res.status).toBe(200);
    const report = res.body.data.report;
    expect(report.jobs.map((j: any) => j.jobId).sort()).toEqual([
      "j_draft",
      "j_ok",
    ]);
    expect(report.summary.totalRevenue).toBe(1200);
  });

  it("period summary margin leaves the VOID job out", async () => {
    seedJobs();
    const res = await request(app)
      .get("/analytics/period-summary")
      .set("Authorization", admin);
    expect(res.status).toBe(200);
    expect(res.body.data.summary.margin.revenue).toBe(1200);
    expect(res.body.data.summary.jobsCompleted).toBe(3);
  });
});
