import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express, { type Express } from "express";
import { randomUUID } from "crypto";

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
import { financeRouter } from "../src/routes/finance";
import { customerRouter } from "../src/routes/customers";
import { jobTemplatesRouter } from "../src/routes/jobTemplates";
import { quoteRef, jobRef } from "../src/utils/doc-numbers";

function buildApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(deserializeUser);
  app.use("/jobs", jobRouter);
  app.use("/finance", financeRouter);
  app.use("/customers", customerRouter);
  app.use("/job-templates", jobTemplatesRouter);
  app.use(errorHandler);
  return app;
}

const app = buildApp();
const COMPANY = "company_1";
const office = authHeader({
  role: "OFFICE",
  companyId: COMPANY,
  userId: "office_1",
});
const admin = authHeader({
  role: "ADMIN",
  companyId: COMPANY,
  userId: "admin_1",
});
const dispatcher = authHeader({
  role: "DISPATCHER",
  companyId: COMPANY,
  userId: "disp_1",
});
const tech = authHeader({
  role: "TECHNICIAN",
  companyId: COMPANY,
  userId: "tech_1",
});

const GEYSER = "11111111-1111-4111-8111-111111111111";
const OTHER_CO_TYPE = "22222222-2222-4222-8222-222222222222";
const RETIRED = "33333333-3333-4333-8333-333333333333";

function seed() {
  fakePrisma.company.seed([
    { id: COMPANY, name: "Mthembu Plumbing", settings: {} },
  ]);
  fakePrisma.customer.seed([
    { id: "cust_1", companyId: COMPANY, name: "Naidoo", status: "ACTIVE" },
  ]);
  fakePrisma.property.seed([
    {
      id: "prop_1",
      companyId: COMPANY,
      customerId: "cust_1",
      addressLine1: "1 Main Rd",
    },
  ]);
  fakePrisma.jobTemplate.seed([
    {
      id: GEYSER,
      companyId: COMPANY,
      name: "Geyser replacement",
      active: true,
      requiredSkills: ["plumbing"],
      defaultPriority: "HIGH",
      defaultChecklist: [
        { label: "Isolate water and power", required: true },
        { label: "Sweep up", required: false },
        { label: "Legacy row without a flag" },
      ],
    },
    {
      id: OTHER_CO_TYPE,
      companyId: "company_2",
      name: "Theirs",
      active: true,
      defaultChecklist: [],
    },
    {
      id: RETIRED,
      companyId: COMPANY,
      name: "Old type",
      active: false,
      defaultChecklist: [],
    },
  ]);
  fakePrisma.estimate.seed([
    {
      id: "est_1",
      number: 7,
      companyId: COMPANY,
      customerId: "cust_1",
      status: "APPROVED",
      templateId: null,
      items: [
        {
          name: "Kwikot 150L geyser",
          quantity: 1,
          unitPrice: 6000,
          type: "MATERIAL",
        },
        { name: "Labour", quantity: 3, unitPrice: 450, type: "LABOR" },
      ],
      total: 7350,
      jobId: null,
    },
  ]);
}

beforeEach(() => {
  fakePrisma.$reset();
  seed();
});

describe("human numbers", () => {
  it("formats quote and job numbers, falling back to the id for unnumbered rows", () => {
    expect(quoteRef({ id: "abcdef1234", number: 12 })).toBe("Q-00012");
    expect(jobRef({ id: "abcdef1234", number: 3 })).toBe("J-00003");
    expect(jobRef({ id: "abcdef1234", number: null })).toBe("#abcdef12");
  });
});

describe("job type on quotes (Q-05)", () => {
  it("converts a quote with the chosen job type: title, type and its checklist", async () => {
    const res = await request(app)
      .post("/finance/estimates/est_1/convert")
      .set("Authorization", office)
      .send({ templateId: GEYSER });
    expect(res.status).toBe(200);
    const job = res.body.data.job;
    expect(job.templateId).toBe(GEYSER);
    expect(job.title).toBe("Geyser replacement");
    expect(job.requiredSkills).toEqual(["plumbing"]);

    const checklist = fakePrisma.jobChecklist.rows.filter(
      (r: any) => r.jobId === job.id,
    );
    expect(checklist.map((c: any) => [c.label, c.required])).toEqual([
      ["Isolate water and power", true],
      ["Sweep up", false],
      ["Legacy row without a flag", true],
    ]);
    // The quote remembers the type it was converted with.
    expect(
      fakePrisma.estimate.rows.find((r: any) => r.id === "est_1").templateId,
    ).toBe(GEYSER);
  });

  it("uses the job type stored on the quote when none is chosen", async () => {
    fakePrisma.estimate.rows.find((r: any) => r.id === "est_1").templateId =
      GEYSER;
    const res = await request(app)
      .post("/finance/estimates/est_1/convert")
      .set("Authorization", office)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.job.templateId).toBe(GEYSER);
  });

  it('titles a quote without a job type by its first line, not "(+N more)"', async () => {
    const res = await request(app)
      .post("/finance/estimates/est_1/convert")
      .set("Authorization", office)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.job.title).toBe("Kwikot 150L geyser");
    expect(res.body.data.job.templateId).toBeNull();
  });

  it("404s another company's job type on conversion and creates no job", async () => {
    const res = await request(app)
      .post("/finance/estimates/est_1/convert")
      .set("Authorization", office)
      .send({ templateId: OTHER_CO_TYPE });
    expect(res.status).toBe(404);
    expect(fakePrisma.job.rows).toHaveLength(0);
  });

  it("stores a job type on a new quote and rejects a retired one", async () => {
    const ok = await request(app)
      .post("/finance/estimates")
      .set("Authorization", office)
      .send({
        customerId: "cust_1",
        items: [],
        total: 100,
        templateId: GEYSER,
      });
    expect(ok.status).toBe(201);
    expect(ok.body.data.estimate.templateId).toBe(GEYSER);

    const retired = await request(app)
      .post("/finance/estimates")
      .set("Authorization", office)
      .send({
        customerId: "cust_1",
        items: [],
        total: 100,
        templateId: RETIRED,
      });
    expect(retired.status).toBe(404);
  });
});

describe("job type on a job (Q-05) and its checklist (Q-10)", () => {
  beforeEach(() => {
    fakePrisma.job.seed([
      {
        id: "job_1",
        companyId: COMPANY,
        customerId: "cust_1",
        propertyId: "prop_1",
        status: "ASSIGNED",
        title: "Geyser",
        templateId: null,
        techId: "tech_1",
        vanId: null,
      },
    ]);
    fakePrisma.jobChecklist.seed([
      {
        id: "chk_1",
        jobId: "job_1",
        label: "Sweep up",
        required: false,
        position: 0,
      },
    ]);
  });

  it("lets the office set the job type and adds the missing checklist items", async () => {
    const res = await request(app)
      .patch("/jobs/job_1")
      .set("Authorization", office)
      .send({ templateId: GEYSER });
    expect(res.status).toBe(200);
    expect(fakePrisma.job.rows[0].templateId).toBe(GEYSER);
    const labels = fakePrisma.jobChecklist.rows
      .filter((r: any) => r.jobId === "job_1")
      .map((r: any) => r.label);
    // "Sweep up" was already there, so it is not duplicated.
    expect(labels.sort()).toEqual([
      "Isolate water and power",
      "Legacy row without a flag",
      "Sweep up",
    ]);
  });

  it("404s another company's job type", async () => {
    const res = await request(app)
      .patch("/jobs/job_1")
      .set("Authorization", office)
      .send({ templateId: OTHER_CO_TYPE });
    expect(res.status).toBe(404);
    expect(fakePrisma.job.rows[0].templateId).toBeNull();
  });

  it("lets the office add a required item, but a technician item is never required", async () => {
    const byOffice = await request(app)
      .post("/jobs/job_1/checklist")
      .set("Authorization", office)
      .send({ label: "Pressure test", required: true });
    expect(byOffice.status).toBe(201);
    expect(byOffice.body.data.item.required).toBe(true);

    const byTech = await request(app)
      .post("/jobs/job_1/checklist")
      .set("Authorization", tech)
      .set("Idempotency-Key", randomUUID())
      .send({ label: "Extra check", required: true });
    expect(byTech.status).toBe(201);
    expect(byTech.body.data.item.required).toBe(false);
  });

  it("lets the office edit an item, and not a technician", async () => {
    const ok = await request(app)
      .put("/jobs/job_1/checklist/chk_1")
      .set("Authorization", office)
      .send({ label: "Sweep up and remove old geyser", required: true });
    expect(ok.status).toBe(200);
    expect(fakePrisma.jobChecklist.rows[0]).toMatchObject({
      label: "Sweep up and remove old geyser",
      required: true,
    });

    const denied = await request(app)
      .put("/jobs/job_1/checklist/chk_1")
      .set("Authorization", tech)
      .send({ required: false });
    expect(denied.status).toBe(403);
  });
});

describe("completion and the checklist (Q-10)", () => {
  const seedJob = (checklist: any[]) =>
    fakePrisma.job.seed([
      {
        id: "job_c",
        companyId: COMPANY,
        customerId: "cust_1",
        propertyId: "prop_1",
        status: "ON_SITE",
        title: "Geyser",
        techId: "tech_1",
        vanId: null,
        checklist,
        signatures: [],
      },
    ]);

  it("blocks completion while a required item is unticked", async () => {
    seedJob([
      { id: "c1", label: "Isolate", required: true, isCompleted: false },
    ]);
    const res = await request(app)
      .patch("/jobs/job_c/status")
      .set("Authorization", office)
      .set("Idempotency-Key", randomUUID())
      .send({ status: "COMPLETED" });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/1 required checklist item not done/);
  });

  it("does not block on an optional item", async () => {
    seedJob([
      { id: "c1", label: "Sweep up", required: false, isCompleted: false },
    ]);
    const res = await request(app)
      .patch("/jobs/job_c/status")
      .set("Authorization", office)
      .set("Idempotency-Key", randomUUID())
      .send({ status: "COMPLETED" });
    expect(res.body.message ?? "").not.toMatch(/checklist/);
  });
});

describe("cost data and the dispatcher (Q-34)", () => {
  beforeEach(() => {
    fakePrisma.job.seed([
      {
        id: "job_d",
        companyId: COMPANY,
        customerId: "cust_1",
        propertyId: "prop_1",
        status: "ASSIGNED",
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
        expenses: [],
        photos: [],
        signatures: [],
        checklist: [],
        purchaseOrders: [
          {
            id: "po_1",
            orderNumber: "PO-1",
            status: "RECEIVED",
            subtotal: 3999,
            total: 4599,
            items: [{ name: "Pipe", qty: 2, unitPrice: 777 }],
          },
        ],
      },
    ]);
  });

  it("strips cost prices and margin for a dispatcher but keeps the selling price", async () => {
    const res = await request(app)
      .get("/jobs/job_d")
      .set("Authorization", dispatcher);
    expect(res.status).toBe(200);
    const job = res.body.data.job;
    expect(job.lineItems[0].unitPrice).toBe(6000);
    expect(job.lineItems[0].unitCost).toBeUndefined();
    expect(job.costSummary).toBeNull();
    expect(job.purchaseOrders[0].total).toBeUndefined();
    const body = JSON.stringify(res.body);
    for (const cost of ["4111", "3999", "4599", "777"])
      expect(body).not.toContain(cost);
  });

  it("keeps the cost summary for the owner", async () => {
    const res = await request(app)
      .get("/jobs/job_d")
      .set("Authorization", admin);
    expect(res.status).toBe(200);
    expect(res.body.data.job.costSummary).toBeTruthy();
    expect(res.body.data.job.lineItems[0].unitCost).toBe(4111);
  });
});

describe("customers (Q-14, Q-36)", () => {
  beforeEach(() => {
    fakePrisma.customer.seed([
      {
        id: "cust_arch",
        companyId: COMPANY,
        name: "Old duplicate",
        status: "ARCHIVED",
      },
    ]);
  });

  it("leaves archived customers out of the list unless asked for", async () => {
    (fakePrisma.job as any).groupBy = async () => [];
    const def = await request(app)
      .get("/customers")
      .set("Authorization", office);
    expect(def.status).toBe(200);
    expect(def.body.data.items.map((c: any) => c.id)).toEqual(["cust_1"]);

    const all = await request(app)
      .get("/customers?includeArchived=true")
      .set("Authorization", office);
    expect(all.body.data.items.map((c: any) => c.id).sort()).toEqual([
      "cust_1",
      "cust_arch",
    ]);
  });

  it("stores account terms, contact person and customer type, and clears the terms override", async () => {
    const created = await request(app)
      .post("/customers")
      .set("Authorization", office)
      .send({
        name: "Seaview Body Corporate",
        customerType: "BODY_CORPORATE",
        contactPerson: "Mr Pillay (managing agent)",
        paymentTermsDays: 30,
      });
    expect(created.status).toBe(201);
    expect(created.body.data.customer).toMatchObject({
      customerType: "BODY_CORPORATE",
      contactPerson: "Mr Pillay (managing agent)",
      paymentTermsDays: 30,
    });

    const id = created.body.data.customer.id;
    const cleared = await request(app)
      .patch(`/customers/${id}`)
      .set("Authorization", office)
      .send({ paymentTermsDays: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.customer.paymentTermsDays).toBeNull();

    const bad = await request(app)
      .patch(`/customers/${id}`)
      .set("Authorization", office)
      .send({ paymentTermsDays: -5 });
    expect(bad.status).toBe(400);
  });
});

describe("job type checklist (Q-10)", () => {
  it("saves a checklist with required items on a job type and rejects blank labels", async () => {
    const ok = await request(app)
      .patch(`/job-templates/${GEYSER}`)
      .set("Authorization", office)
      .send({ defaultChecklist: [{ label: "Pressure test", required: true }] });
    expect(ok.status).toBe(200);
    expect(
      fakePrisma.jobTemplate.rows.find((t: any) => t.id === GEYSER)
        .defaultChecklist,
    ).toEqual([{ label: "Pressure test", required: true }]);
    // A partial update leaves the other fields alone.
    expect(
      fakePrisma.jobTemplate.rows.find((t: any) => t.id === GEYSER).name,
    ).toBe("Geyser replacement");

    const bad = await request(app)
      .patch(`/job-templates/${GEYSER}`)
      .set("Authorization", office)
      .send({ defaultChecklist: [{ label: "   " }] });
    expect(bad.status).toBe(400);
  });
});

describe('checklistFromTemplate', () => {
    it('keeps items saved before the required flag existed required', async () => {
        const { checklistFromTemplate } = await import('../src/modules/job-templates/job-templates.service');
        const rows = checklistFromTemplate({
            defaultChecklist: [{ label: 'Pressure test done' }, { label: 'Photos', required: false }, { label: 'CoC', required: true }],
        });
        expect(rows.map((r) => r.required)).toEqual([true, false, true]);
    });
});
