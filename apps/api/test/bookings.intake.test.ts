import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";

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
    notifyStaff: vi.fn().mockResolvedValue(undefined),
    notify: vi.fn(),
  },
}));
const { sendSms, sendWhatsapp, sendEmail, waConfigured } = vi.hoisted(() => ({
  sendSms: vi.fn(async (..._a: unknown[]) => undefined),
  sendWhatsapp: vi.fn(
    async (..._a: unknown[]): Promise<unknown> => ({ ok: true }),
  ),
  sendEmail: vi.fn(async (..._a: unknown[]) => undefined),
  waConfigured: { value: false },
}));
vi.mock("../src/services/notifications/sms.service", () => ({
  smsService: { sendText: sendSms },
}));
vi.mock("../src/services/notifications/whatsapp.service", () => ({
  whatsappService: {
    sendUpdate: sendWhatsapp,
    isConfigured: () => waConfigured.value,
  },
}));
vi.mock("../src/services/notifications/email.service", () => ({
  emailService: { sendRaw: sendEmail },
}));

import { fakePrisma } from "./helpers/db";
import { authHeader } from "./helpers/app";
import { deserializeUser } from "../src/middleware/auth";
import { errorHandler } from "../src/middleware/error";
import { bookingsRouter, publicBookingsRouter } from "../src/routes/bookings";
import {
  looksUrgent,
  samePhone,
} from "../src/modules/bookings/booking-intake";
import { toSaE164 } from "../src/utils/phone";

const COMPANY = "company_1";
const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use("/public/bookings", publicBookingsRouter);
app.use("/bookings", bookingsRouter);
app.use(errorHandler);

const office = authHeader({
  role: "OFFICE",
  companyId: COMPANY,
  userId: "office_1",
});
const flush = () => new Promise((r) => setTimeout(r, 5));
const submit = (body: Record<string, unknown>) =>
  request(app).post(`/public/bookings/${COMPANY}`).send(body);

beforeEach(() => {
  fakePrisma.$reset();
  sendSms.mockClear();
  sendWhatsapp.mockClear();
  sendEmail.mockClear();
  waConfigured.value = false;
  fakePrisma.company.seed([
    {
      id: COMPANY,
      name: "Mthembu Plumbing",
      settings: { notifications: { enabled: true } },
    },
    { id: "company_2", name: "Other Co", settings: {} },
  ]);
});

describe("helpers", () => {
  it("only hints at urgency from wording, without the common false alarms", () => {
    expect(
      looksUrgent({
        description: "Pipe burst in garden, water spraying everywhere",
      }),
    ).toBe(true);
    expect(
      looksUrgent({ description: "Install 2 flood lights in the yard" }),
    ).toBe(false);
    expect(
      looksUrgent({ description: "Smoke detector install, not urgent" }),
    ).toBe(false);
    expect(looksUrgent({ description: "Dripping kitchen tap" })).toBe(false);
  });

  it("matches SA numbers across formats and only normalises SA numbers", () => {
    expect(samePhone("082 123 4567", "+27 82 123 4567")).toBe(true);
    expect(samePhone("0821234567", "0831234567")).toBe(false);
    expect(toSaE164("082 123 4567")).toBe("+27821234567");
    expect(toSaE164("+27 82 123 4567")).toBe("+27821234567");
    expect(toSaE164("+44 7700 900123")).toBeNull();
  });
});

describe("POST /public/bookings/:companyId", () => {
  it("sets urgent only from the tickbox and acknowledges by SMS in +27 form", async () => {
    const res = await submit({
      name: "Sarah Ngcobo",
      phone: "082 123 4567",
      email: "sarah@example.co.za",
      description: "Burst pipe!",
      urgent: true,
    });
    expect(res.status).toBe(201);
    expect(fakePrisma.bookingRequest.rows[0].urgent).toBe(true);
    await flush();
    expect(sendSms).toHaveBeenCalledWith(
      "+27821234567",
      expect.stringMatching(/^Hi Sarah, Mthembu Plumbing.*urgent request/),
      COMPANY,
      "booking_received",
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("does not mark wording-only requests urgent", async () => {
    await submit({
      name: "Jabu",
      phone: "0821234567",
      description: "Pipe burst in the garden",
    });
    expect(fakePrisma.bookingRequest.rows[0].urgent).toBe(false);
  });

  it("never texts a foreign number and strips links from the greeting", async () => {
    await submit({
      name: "https://evil.example/pay Bob",
      phone: "+44 7700 900123",
      email: "v@example.com",
      description: "Leaking tap here",
    });
    await flush();
    expect(sendSms).not.toHaveBeenCalled();
    const text = String(sendEmail.mock.calls[0]?.[2] ?? "");
    expect(text).not.toMatch(/evil\.example|https?:/);
  });

  it("acknowledges a number at most once a day", async () => {
    await submit({
      name: "Jabu",
      phone: "0821234567",
      description: "Blocked drain",
    });
    await flush();
    // The fake stamps a fixed createdAt; make the first request recent.
    fakePrisma.bookingRequest.rows.forEach(
      (r: any) => (r.createdAt = new Date()),
    );
    await submit({
      name: "Jabu",
      phone: "+27 82 123 4567",
      description: "Blocked drain again",
    });
    await flush();
    expect(sendSms).toHaveBeenCalledTimes(1);
  });

  it("sends the WhatsApp update template when WhatsApp is live (it does its own SMS fallback)", async () => {
    fakePrisma.company.rows[0].settings = {
      notifications: { enabled: true },
      integrations: { whatsapp: { enabled: true } },
    };
    waConfigured.value = true;
    await submit({
      name: "Jabu",
      phone: "0821234567",
      description: "Blocked drain",
    });
    await flush();
    expect(sendWhatsapp).toHaveBeenCalledTimes(1);
    expect(sendWhatsapp.mock.calls[0][1]).toMatchObject({ companyName: "Mthembu Plumbing", template: "booking_received" });
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("sends nothing when customer messages are switched off, and bounds every field", async () => {
    fakePrisma.company.rows[0].settings = { notifications: { enabled: false } };
    await submit({
      name: "Jabu",
      phone: "0821234567",
      description: "Blocked kitchen drain",
    });
    await flush();
    expect(sendSms).not.toHaveBeenCalled();
    const long = await submit({
      name: "x".repeat(500),
      phone: "0821234567",
      description: "Blocked drain",
    });
    expect(long.status).toBe(400);
  });
});

describe("POST /public/bookings/:companyId validation", () => {
  const valid = { name: "Jabu", description: "Blocked kitchen drain" };

  it("rejects letters and too-short numbers as a phone, with a message the customer can read", async () => {
    for (const phone of ["abcdefg", "082 abc 4567", "12345", "1234567"]) {
      const res = await submit({ ...valid, phone });
      expect(res.status).toBe(400);
      expect(res.body.errors).toEqual([
        { field: "phone", message: expect.stringContaining("valid phone number") },
      ]);
    }
    expect(fakePrisma.bookingRequest.rows).toHaveLength(0);
  });

  it("accepts SA formats and international numbers", async () => {
    for (const phone of ["0821234567", "082 123 4567", "+27 82 123 4567", "(082) 123-4567", "+44 7700 900123"]) {
      expect((await submit({ ...valid, phone })).status).toBe(201);
    }
  });

  it("names the field and the limit when text is too long", async () => {
    const res = await submit({ ...valid, phone: "0821234567", description: "x".repeat(2001) });
    expect(res.status).toBe(400);
    expect(res.body.errors[0]).toEqual({ field: "description", message: expect.stringContaining("2000") });
  });

  it("tells a customer how to opt out in the first SMS", async () => {
    await submit({ ...valid, phone: "0821234567" });
    await flush();
    expect(sendSms.mock.calls[0][1]).toMatch(/Reply STOP to opt out\.$/);
  });
});

describe("GET /bookings", () => {
  it("adds a may-be-urgent hint for wording without changing the stored flag", async () => {
    fakePrisma.bookingRequest.seed([
      {
        id: "b1",
        companyId: COMPANY,
        status: "NEW",
        urgent: false,
        name: "A",
        description: "Pipe burst, water everywhere",
        createdAt: new Date(),
      },
    ]);
    const res = await request(app)
      .get("/bookings")
      .set("Authorization", office);
    expect(res.body.data.bookings[0]).toMatchObject({
      urgent: false,
      mayBeUrgent: true,
    });
  });
});

describe("converting bookings", () => {
  const seedBooking = (over: Record<string, unknown> = {}) =>
    fakePrisma.bookingRequest.seed([
      {
        id: "bk_1",
        companyId: COMPANY,
        status: "NEW",
        customerId: null,
        urgent: false,
        name: "Peter Okonkwo",
        email: null,
        phone: "+27 82 555 0101",
        addressLine1: "12 Oak Ave",
        city: "Randburg",
        state: "Gauteng",
        zip: "2194",
        serviceType: "Geyser",
        description: "Need a 150L geyser quoted",
        preferredDate: null,
        ...over,
      },
    ]);

  it("reuses a live customer with the same number and name; urgent becomes EMERGENCY", async () => {
    fakePrisma.customer.seed([
      {
        id: "cust_peter",
        companyId: COMPANY,
        name: "Peter O",
        phone: "082 555 0101",
        email: null,
        deletedAt: null,
      },
    ]);
    seedBooking({ urgent: true });
    const res = await request(app)
      .post("/bookings/bk_1/convert")
      .set("Authorization", office);
    expect(res.status).toBe(201);
    expect(fakePrisma.customer.rows).toHaveLength(1);
    expect(fakePrisma.job.rows[0]).toMatchObject({
      customerId: "cust_peter",
      priority: "EMERGENCY",
    });
  });

  it("does not merge into a deleted customer, or a stranger who only shares an email", async () => {
    fakePrisma.customer.seed([
      {
        id: "cust_gone",
        companyId: COMPANY,
        name: "Peter Okonkwo",
        phone: "082 555 0101",
        email: null,
        deletedAt: new Date(),
      },
      {
        id: "cust_mary",
        companyId: COMPANY,
        name: "Mary Smith",
        phone: null,
        email: "home@example.co.za",
        deletedAt: null,
      },
    ]);
    seedBooking({ email: "home@example.co.za" });
    const res = await request(app)
      .post("/bookings/bk_1/convert")
      .set("Authorization", office);
    expect(res.status).toBe(201);
    expect(fakePrisma.customer.rows).toHaveLength(3);
    expect(["cust_gone", "cust_mary"]).not.toContain(
      fakePrisma.job.rows[0].customerId,
    );
  });

  it("turns a quote request into a draft quote with the request on the customer record", async () => {
    seedBooking();
    const res = await request(app)
      .post("/bookings/bk_1/convert-quote")
      .set("Authorization", office);
    expect(res.status).toBe(201);
    expect(fakePrisma.estimate.rows[0]).toMatchObject({
      companyId: COMPANY,
      status: "DRAFT",
    });
    expect(fakePrisma.customerNote.rows[0].body).toBe(
      "Need a 150L geyser quoted",
    );
    expect(fakePrisma.job.rows).toHaveLength(0);

    const again = await request(app)
      .post("/bookings/bk_1/convert-quote")
      .set("Authorization", office);
    expect(again.status).toBe(409);
    expect(fakePrisma.estimate.rows).toHaveLength(1);
  });

  it("404s another company's booking and refuses technicians", async () => {
    seedBooking({ companyId: "company_2" });
    const foreign = await request(app)
      .post("/bookings/bk_1/convert-quote")
      .set("Authorization", office);
    expect(foreign.status).toBe(404);
    const tech = await request(app)
      .post("/bookings/bk_1/convert-quote")
      .set(
        "Authorization",
        authHeader({ role: "TECHNICIAN", companyId: COMPANY, userId: "t1" }),
      );
    expect(tech.status).toBe(403);
  });
});
