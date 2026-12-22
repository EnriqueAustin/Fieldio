/**
 * Runs the weekly QA workflow (docs/qa/weekly-workflow-plan.md) against a running
 * QA API: a new plumbing firm set up on Monday, worked through to Friday's reports.
 *
 *   DATABASE_URL=postgresql://postgres:postgres@localhost:5434/fieldio_qa?schema=public \
 *     npx tsx scripts/qa-week.ts [state-file]
 *
 * Refuses anything but a local API and a database with "qa" in its name. Logins for
 * the browser checks are written to the state file (default .qa/week.json, git-ignored).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import sharp from "sharp";
import { prisma } from "@fieldio/database";
import { authService } from "../src/modules/auth/auth.service";

const API = process.env.QA_API_URL ?? "http://localhost:3021";
const STATE_FILE = resolve(process.argv[2] ?? "../../.qa/week.json");
if (!/^http:\/\/localhost:/.test(API))
  throw new Error("QA runs against a local API only");
if (!/\/[^/?]*qa[^/?]*(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("DATABASE_URL must point at a QA database");
}

type Res = { status: number; body: any; type: string; size: number };
type Call = (
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
) => Promise<Res>;

const results: { day: string; step: string; ok: boolean; note?: string }[] = [];
let day = "Mon";
function check(step: string, ok: unknown, note?: unknown) {
  results.push({
    day,
    step,
    ok: Boolean(ok),
    note: ok ? undefined : JSON.stringify(note)?.slice(0, 300),
  });
}

const client =
  (token?: string): Call =>
  async (method, path, body, headers = {}) => {
    const form = body instanceof FormData;
    const res = await fetch(API + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body && !form ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: form ? (body as FormData) : body ? JSON.stringify(body) : undefined,
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const type = res.headers.get("content-type") ?? "";
    return {
      status: res.status,
      type,
      size: buf.length,
      body: type.includes("json")
        ? JSON.parse(buf.toString())
        : buf.toString("latin1"),
    };
  };
const ok = (r: Res) => r.status >= 200 && r.status < 300;
const key = () => ({ "Idempotency-Key": randomUUID() });
const anon = client();

async function signIn(email: string, password: string) {
  const r = await anon("POST", "/auth/login", { email, password });
  if (!ok(r))
    throw new Error(`sign-in failed for ${email}: ${JSON.stringify(r.body)}`);
  return client(r.body.data.accessToken);
}

/** Any key that would show a technician money. */
function priceKeys(value: unknown, path = ""): string[] {
  if (Array.isArray(value))
    return value.flatMap((v, i) => priceKeys(v, `${path}[${i}]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([k, v]) =>
    /^(unitPrice|unitCost|costPrice|total|subtotal|margin|hourlyCost|amountDue)$/.test(
      k,
    ) && v != null
      ? [`${path}.${k}`]
      : priceKeys(v, `${path}.${k}`),
  );
}

const at = (dayOffset: number, hour: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + dayOffset);
  d.setUTCHours(hour - 2, 0, 0, 0);
  return d.toISOString();
};

async function main() {
  const run = Date.now().toString(36);
  const password = `Qa1${randomBytes(9).toString("base64url")}`;
  const mail = (who: string) => `${who}.${run}@qa.example.test`;

  const { company } = await authService.register({
    companyName: `Mthembu Plumbing QA ${run}`,
    email: mail("sipho"),
    password,
    firstName: "Sipho",
    lastName: "Mthembu",
  });
  const owner = await signIn(mail("sipho"), password);
  let r = await owner("PATCH", "/company/me", {
    settings: {
      contact: { phone: "031 555 0101", address: "12 Umgeni Rd, Durban" },
      billing: {
        taxNumber: "4123456789",
        eftDetails: {
          bankName: "FNB",
          accountName: "Mthembu Plumbing",
          accountNumber: "62000000000",
          branchCode: "250655",
        },
      },
    },
  });
  check("Owner signs in and saves company details", ok(r), r.body);

  const people: Record<string, string> = {};
  for (const [who, role] of [
    ["thandi", "DISPATCHER"],
    ["nomsa", "OFFICE"],
    ["bongani", "TECHNICIAN"],
    ["lerato", "TECHNICIAN"],
  ]) {
    r = await owner("POST", "/users", {
      email: mail(who),
      password,
      role,
      firstName: who[0].toUpperCase() + who.slice(1),
      lastName: "QA",
    });
    check(`Add ${who} (${role})`, r.status === 201, r.body);
    people[who] = r.body.data?.user?.id;
  }
  r = await owner("PATCH", `/users/${people.bongani}`, {
    canIssueCoC: true,
    hourlyCost: 180,
  });
  check("Only Bongani may issue a CoC", ok(r), r.body);
  const [thandi, nomsa, bongani, lerato] = await Promise.all(
    ["thandi", "nomsa", "bongani", "lerato"].map((w) =>
      signIn(mail(w), password),
    ),
  );

  const items: Record<string, any> = {};
  for (const [name, unitPrice, costPrice, type] of [
    ["Geyser 150 L", 6500, 4300, "MATERIAL"],
    ["Labour per hour", 550, 180, "LABOR"],
    ["Call-out fee", 650, 200, "SERVICE"],
    ["Drain cleaning", 950, 250, "SERVICE"],
  ] as const) {
    r = await owner("POST", "/price-book", {
      name,
      unitPrice,
      costPrice,
      type,
    });
    items[name] = r.body.data?.item;
    check(`Price book: ${name}`, r.status === 201 && items[name]?.id, r.body);
  }
  r = await owner("POST", "/digital-forms/library/plumbing-geyser-coc-record");
  const coc = r.body.data?.template;
  check("Add the PIRB CoC record", ok(r) && coc, r.body);
  r = await owner("POST", "/job-templates", {
    name: "Geyser replacement",
    defaultDurationMin: 240,
    defaultChecklist: [{ label: "Isolate power and water", required: true }],
  });
  const jobType = r.body.data?.template;
  check("Geyser job type with a checklist", ok(r) && jobType, r.body);
  r = await owner("PATCH", `/digital-forms/templates/${coc.id}`, {
    schema: {
      ...coc.schema,
      requiredForCompletion: true,
      requiredForJobTemplateIds: [jobType.id],
    },
  });
  check("CoC required on geyser jobs", ok(r), r.body);

  const customer = async (name: string, phone: string, extra = {}) => {
    const res = await nomsa("POST", "/customers", {
      name,
      phone,
      ...extra,
      property: {
        addressLine1: "4 Marine Dr",
        city: "Durban",
        state: "KZN",
        zip: "4001",
      },
    });
    const id = res.body.data?.customer?.id;
    const full = await nomsa("GET", `/customers/${id}`);
    check(
      `Customer: ${name}`,
      res.status === 201 && full.body.data?.customer?.properties?.[0]?.id,
      res.body,
    );
    return { id, propertyId: full.body.data?.customer?.properties?.[0]?.id };
  };
  const naidoo = await customer("Mrs Naidoo", "082 555 0111");
  const vdm = await customer("Mr van der Merwe", "083 555 0112");
  const umhlanga = await customer(
    "Umhlanga Ridge Body Corporate",
    "084 555 0113",
    {
      customerType: "BODY_CORPORATE",
      paymentTermsDays: 30,
      email: "bc@qa.example.test",
    },
  );

  const quote = async (
    customerId: string,
    lines: any[],
    templateId?: string,
  ) => {
    const total = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
    const res = await nomsa("POST", "/finance/estimates", {
      customerId,
      items: lines,
      total,
      templateId,
    });
    const id = res.body.data?.estimate?.id;
    const sent = await nomsa("POST", `/finance/estimates/${id}/send`);
    check("Create and send a quote", ok(res) && ok(sent), [
      res.body,
      sent.body,
    ]);
    return id as string;
  };
  const geyserLines = [
    {
      name: "Geyser 150 L",
      quantity: 1,
      unitPrice: 6500,
      type: "MATERIAL",
      priceBookItemId: items["Geyser 150 L"].id,
    },
    {
      name: "Labour per hour",
      quantity: 4,
      unitPrice: 550,
      type: "LABOR",
      priceBookItemId: items["Labour per hour"].id,
    },
  ];
  const q1 = await quote(naidoo.id, geyserLines, jobType.id);
  const q2 = await quote(vdm.id, [
    { name: "Drain cleaning", quantity: 1, unitPrice: 950, type: "SERVICE" },
  ]);

  const link = async (customerId: string) => {
    const res = await nomsa(
      "POST",
      `/portal/customers/${customerId}/portal-link`,
    );
    return String(res.body.data?.url ?? "")
      .split("/")
      .pop()!;
  };
  const naidooPortal = await link(naidoo.id);
  const ink = await sharp(Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1050" height="480"><rect width="100%" height="100%" fill="#fff"/><path d="M80 300 C200 60 260 420 380 220 S600 380 700 180 900 320 980 240" fill="none" stroke="#111" stroke-width="6"/></svg>',
    )).png().toBuffer();
    const signature = `data:image/png;base64,${ink.toString("base64")}`;
  r = await anon("GET", `/public/portal/${naidooPortal}`);
  check(
    "Customer sees the quote with its lines (Q-02)",
    ok(r) && JSON.stringify(r.body).includes("Geyser 150 L"),
    r.status,
  );
  r = await anon(
    "POST",
    `/public/portal/${naidooPortal}/estimates/${q1}/approve`,
    { signerName: "P Naidoo", signatureUrl: signature },
  );
  check("Customer signs a phone-size signature (Q-01)", ok(r), r.body);
  r = await anon(
    "POST",
    `/public/portal/${await link(vdm.id)}/estimates/${q2}/decline`,
    { reason: "PRICE" },
  );
  if (!ok(r))
    r = await anon(
      "POST",
      `/public/portal/${await link(vdm.id)}/estimates/${q2}/decline`,
      {},
    );
  check("Customer declines a quote", ok(r), r.body);

  r = await nomsa("GET", `/finance/estimates/${q1}`);
  let j1 = r.body.data?.estimate?.jobId as string | undefined;
  if (!j1) {
    r = await nomsa("POST", `/finance/estimates/${q1}/convert`, {}, key());
    j1 = r.body.data?.job?.id;
  }
  r = await thandi("GET", `/jobs/${j1}`);
  check(
    "Accepted quote becomes a geyser job with its type (Q-05)",
    r.body.data?.job?.templateId === jobType.id,
    r.body,
  );

  r = await owner("POST", "/vans", { name: "Crew bakkie", plate: `ND ${run}` });
  const van = r.body.data?.van;
  check("Add the crew bakkie", ok(r) && van?.id, r.body);
  for (const who of ["bongani", "lerato"]) {
    r = await owner("POST", `/vans/${van?.id}/members`, {
      userId: people[who],
      role: who === "bongani" ? "DRIVER" : "HELPER",
    });
    if (!ok(r))
      r = await owner("POST", `/vans/${van?.id}/members`, {
        userId: people[who],
      });
    check(`${who} joins the crew`, ok(r), r.body);
  }

  r = await thandi("PATCH", `/schedule/jobs/${j1}`, {
    techId: people.bongani,
    scheduledStart: at(0, 8),
    scheduledEnd: at(0, 12),
    allowOverlap: true,
  });
  check("Dispatcher books the geyser job for Bongani", ok(r), r.body);
  const book = async (title: string, c: typeof naidoo, extra: object) => {
    const res = await thandi("POST", "/schedule/jobs", {
      customerId: c.id,
      propertyId: c.propertyId,
      title,
      allowOverlap: true,
      ...extra,
    });
    check(`Book: ${title}`, ok(res), res.body);
    return (res.body.data?.job?.id ?? res.body.data?.event?.id) as string;
  };
  const drain = await book("Blocked drain", vdm, {
    techId: people.lerato,
    scheduledStart: at(0, 9),
    scheduledEnd: at(0, 10),
  });
  const burst = await book("Burst pipe - Block A", umhlanga, {
    vanId: van?.id,
    scheduledStart: at(1, 9),
    scheduledEnd: at(1, 11),
  });
  const tap = await book("Leaking tap", vdm, {
    techId: people.lerato,
    scheduledStart: at(2, 9),
    scheduledEnd: at(2, 10),
  });

  day = "Tue";
  r = await bongani("GET", "/jobs/assigned/me");
  check(
    "Bongani sees his jobs, crew job included",
    ok(r) && [j1, burst].every((id) => JSON.stringify(r.body).includes(id!)),
    r.status,
  );
  check(
    "No prices in the tech list",
    priceKeys(r.body).length === 0,
    priceKeys(r.body),
  );
  const status = (who: Call, id: string, s: string, extra = {}) =>
    who("PATCH", `/jobs/${id}/status`, { status: s, ...extra }, key());
  r = await status(bongani, j1!, "EN_ROUTE");
  check("Start route", ok(r), r.body);
  r = await status(bongani, j1!, "ON_SITE");
  check("Arrive", ok(r), r.body);
  r = await bongani("GET", `/jobs/${j1}`);
  check(
    "No prices in the tech job",
    ok(r) && priceKeys(r.body).length === 0,
    priceKeys(r.body),
  );
  const checklist = r.body.data?.job?.checklist ?? [];
  check(
    "Job type checklist came with the quote",
    checklist.length === 1,
    checklist,
  );

  const jpeg = await sharp({
    create: { width: 640, height: 480, channels: 3, background: "#557799" },
  })
    .jpeg()
    .toBuffer();
  const photo = async (who: Call, jobId: string, headers = key()) => {
    const form = new FormData();
    form.append(
      "photo",
      new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }),
      "photo.jpg",
    );
    return who("POST", `/media/jobs/${jobId}/photos`, form, headers);
  };
  r = await photo(bongani, j1!);
  const photoId = r.body.data?.photo?.id;
  check("Photo uploads to storage", ok(r) && photoId, r.body);

  r = await status(bongani, j1!, "COMPLETED");
  check("Can’t complete with the checklist open", r.status === 400, r.status);
  for (const c of checklist) {
    const t = await bongani(
      "PATCH",
      `/jobs/${j1}/checklist/${c.id}`,
      { isCompleted: true },
      key(),
    );
    check("Tick the checklist", ok(t), t.body);
  }
  r = await bongani(
    "POST",
    `/jobs/${j1}/signatures`,
    { signerName: "P Naidoo", signatureDataUrl: signature },
    key(),
  );
  check("Customer signs on the phone", ok(r), r.body);
  r = await status(bongani, j1!, "COMPLETED");
  check(
    "Can’t complete without the CoC",
    r.status === 400 && /form/i.test(r.body.message),
    r.body,
  );

  const answers = Object.fromEntries(
    (coc.schema.fields as any[])
      .filter((f) => f.required && f.type !== "section")
      .map((f) => [
        f.key,
        f.type === "photo"
          ? [{ photoId }]
          : f.type === "passfail"
            ? "pass"
            : f.type === "checkbox"
              ? true
              : f.type === "number"
                ? 150
                : f.type === "date"
                  ? new Date().toISOString().slice(0, 10)
                  : f.type === "select"
                    ? f.options[0]
                    : f.type === "signature"
                      ? signature
                      : `QA ${f.label}`,
      ]),
  );
  r = await lerato(
    "POST",
    "/digital-forms/submissions",
    { templateId: coc.id, jobId: drain, data: answers },
    key(),
  );
  check("Lerato can’t issue a CoC", r.status === 403, r.status);
  const replay = key();
  r = await bongani(
    "POST",
    "/digital-forms/submissions",
    { templateId: coc.id, jobId: j1, data: answers },
    replay,
  );
  const submission = r.body.data?.submission;
  check("Bongani files the CoC", ok(r) && submission?.id, r.body);
  const again = await bongani(
    "POST",
    "/digital-forms/submissions",
    { templateId: coc.id, jobId: j1, data: answers },
    replay,
  );
  check(
    "An offline replay files it only once",
    again.body.data?.submission?.id === submission?.id,
    again.body,
  );
  r = await nomsa("GET", `/digital-forms/submissions/${submission?.id}/pdf`);
  check(
    "CoC PDF opens for the office",
    ok(r) && r.body.startsWith("%PDF"),
    r.status,
  );
  r = await bongani(
    "POST",
    `/jobs/${j1}/line-items`,
    {
      name: "Call-out fee",
      quantity: 1,
      priceBookItemId: items["Call-out fee"].id,
    },
    key(),
  );
  check(
    "Tech adds a part with no price in the reply",
    ok(r) && priceKeys(r.body).length === 0,
    r.body,
  );
  const tapTime = new Date(Date.now() - 1000).toISOString();
  r = await status(bongani, j1!, "COMPLETED", { clientAt: tapTime });
  check("Bongani completes the job", ok(r), r.body);
  for (const s of ["EN_ROUTE", "ON_SITE"])
    check(`Lerato: ${s}`, ok(await status(lerato, drain, s)));
  r = await lerato("GET", `/finance/invoices`);
  check("Techs can’t open invoices", r.status === 403, r.status);
  r = await lerato(
    "POST",
    `/jobs/${drain}/line-items`,
    {
      name: "Drain cleaning",
      quantity: 1,
      priceBookItemId: items["Drain cleaning"].id,
    },
    key(),
  );
  check("Lerato adds the drain cleaning", ok(r), r.body);
  await lerato(
    "POST",
    `/jobs/${drain}/signatures`,
    { signerName: "J vd Merwe", signatureDataUrl: signature },
    key(),
  );
  r = await status(lerato, drain, "COMPLETED");
  check("A drain job needs no CoC", ok(r), r.body);

  day = "Wed";
  r = await thandi("PATCH", `/schedule/jobs/${tap}`, {
    scheduledStart: at(3, 11),
    scheduledEnd: at(3, 12),
    notifyCustomer: true,
    allowOverlap: true,
  });
  check("Customer moves a job", ok(r), r.body);
  r = await thandi("POST", "/jobs/quick", {
    customerName: "Spice Route Cafe",
    customerPhone: "081 555 0114",
    addressLine1: "9 Florida Rd",
    city: "Durban",
    title: "Kitchen drain blocked",
    priority: "EMERGENCY",
    techId: people.lerato,
    scheduledStart: at(0, 14),
    scheduledEnd: at(0, 15),
  });
  check("Emergency job in one step", ok(r), r.body);
  const emergency = r.body.data?.job?.id;
  r = await thandi("GET", `/schedule/jobs/${emergency}/suggest-techs`);
  check("Suggest a tech", ok(r), r.body);
  r = await thandi("POST", `/jobs/${tap}/cancel`, {
    reason: "Customer fixed it",
  });
  check("Cancel a job", ok(r), r.body);
  check("Crew: Bongani drives", ok(await status(bongani, burst, "EN_ROUTE")));
  r = await lerato(
    "POST",
    `/jobs/${burst}/notes`,
    { message: "Isolated the riser" },
    key(),
  );
  check("Crew: Lerato notes from her phone", ok(r), r.body);
  const tracking = await prisma.job.findUnique({
    where: { id: burst },
    select: { customerTrackingToken: true },
  });
  r = await anon("GET", `/public/track/${tracking?.customerTrackingToken}`);
  check("Tracking link opens", ok(r), r.status);
  check("Crew: arrive", ok(await status(bongani, burst, "ON_SITE")));
  await nomsa(
    "POST",
    `/jobs/${burst}/line-items`,
    {
      name: "Burst pipe repair",
      quantity: 1,
      unitPrice: 2400,
      type: "SERVICE",
    },
    key(),
  );
  r = await thandi("POST", `/jobs/${burst}/complete`, {});
  check("Office closes the crew job", ok(r), r.body);

  day = "Thu";
  r = await nomsa("GET", "/finance/invoices/uninvoiced-jobs");
  const queue = JSON.stringify(r.body);
  check(
    "Ready-to-invoice lists every finished job",
    [j1, drain, burst].every((id) => queue.includes(id!)),
    r.body,
  );
  const invoice = async (jobId: string) => {
    const res = await nomsa(
      "POST",
      `/finance/jobs/${jobId}/invoice`,
      {},
      key(),
    );
    check(
      "Invoice a finished job",
      ok(res) && res.body.data?.invoice?.id,
      res.body,
    );
    return res.body.data?.invoice;
  };
  const [i1, i2, i3] = [
    await invoice(j1!),
    await invoice(drain),
    await invoice(burst),
  ];
  const net = 6500 + 4 * 550 + 650;
  check(
    "Total is the parts used plus 15% VAT",
    Math.abs(Number(i1.total) - net * 1.15) < 0.01,
    { total: i1.total, expected: net * 1.15 },
  );
  for (const inv of [i1, i2, i3]) {
    r = await nomsa("POST", `/finance/invoices/${inv.id}/send`, {}, key());
    check(
      "Send reaches a phone-only customer (Q-03)",
      ok(r) && r.body.data?.delivery,
      r.body,
    );
  }
  r = await nomsa("GET", `/payments/invoices/${i1.id}/pay-link`);
  const payToken = String(r.body.data?.url ?? "")
    .split("/")
    .pop();
  r = await anon("GET", `/public/payments/invoices/${payToken}`);
  check("Customer opens the invoice", ok(r), r.status);
  r = await anon("GET", `/public/payments/invoices/${payToken}/pdf`);
  check(
    "Customer downloads the PDF",
    ok(r) && r.body.startsWith("%PDF"),
    r.status,
  );
  r = await nomsa(
    "POST",
    `/payments/invoices/${i1.id}/record`,
    { amount: Number(i1.total), method: "EFT", reference: "NAIDOO" },
    key(),
  );
  check(
    "EFT in full settles it",
    ok(r) && r.body.data?.invoice?.status === "PAID",
    r.body,
  );
  r = await nomsa(
    "POST",
    `/payments/invoices/${i2.id}/record`,
    { amount: 500, method: "EFT" },
    key(),
  );
  check(
    "Part payment leaves a balance",
    ok(r) && r.body.data?.invoice?.status !== "PAID",
    r.body,
  );
  const past = new Date(Date.now() - 45 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await prisma.invoice.update({
    where: { id: i3.id },
    data: { dueDate: new Date(past), createdAt: new Date(past) },
  });
  r = await nomsa("POST", `/finance/invoices/${i3.id}/reminder`, {}, key());
  check("Remind the body corporate", ok(r), r.body);
  r = await nomsa("POST", "/statements/build", {
    customerId: umhlanga.id,
    periodStart: past,
    periodEnd: new Date().toISOString().slice(0, 10),
  });
  const statement = r.body.data?.statement;
  check("Build a statement", ok(r) && statement?.id, r.body);
  r = await nomsa("GET", `/statements/${statement?.id}/pdf`);
  check("Statement PDF", ok(r) && r.body.startsWith("%PDF"), r.status);
  r = await nomsa("POST", "/credit-notes", {
    invoiceId: i2.id,
    customerId: vdm.id,
    amount: 115,
    reason: "Overcharged",
    items: [{ name: "Overcharge", quantity: 1, unitPrice: 100 }],
  });
  const note = r.body.data?.note;
  check("Raise a credit note", ok(r) && note?.id, r.body);
  r = await nomsa("POST", `/credit-notes/${note?.id}/issue`);
  check("Issue the credit note", ok(r), r.body);

  day = "Fri";
  for (const path of [
    "/finance/invoices/aging",
    "/analytics/dashboard",
    "/analytics/period-summary",
    "/analytics/job-costing",
    "/analytics/timesheet",
    "/analytics/tech-earnings",
    "/analytics/kpi",
    "/finance/export/sage/invoices",
    "/finance/export/sage/payments",
    "/finance/export/sage/customers",
    "/finance/export/sage/job-costing",
  ]) {
    r = await owner("GET", path);
    check(`Report ${path}`, ok(r) && r.size > 20, r.body);
  }
  const hours = await prisma.timeEntry.findMany({
    where: { companyId: company.id },
  });
  check(
    "Job status drove both techs’ hours",
    ["bongani", "lerato"].every((w) =>
      hours.some((h) => h.userId === people[w]),
    ),
    hours.length,
  );
  r = await anon("GET", `/public/bookings/${company.id}/windows`);
  const windows = r.body.data?.windows ?? [];
  check(
    "Booking page offers times, not Christmas Day",
    windows.length > 0 && !JSON.stringify(windows).includes("-12-25"),
    windows.slice(0, 3),
  );
  r = await anon("POST", `/public/bookings/${company.id}`, {
    name: "New Customer",
    phone: "082 555 0199",
    description: "Geyser is leaking badly",
  });
  check("New customer books online", r.status === 201, r.body);
  r = await thandi("GET", "/bookings");
  check(
    "The booking reaches the office",
    JSON.stringify(r.body).includes("New Customer"),
    r.body,
  );
  const stuck = await prisma.notificationLog.count({
    where: { companyId: company.id, status: "FAILED" },
  });
  check("No customer message failed", stuck === 0, stuck);

  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(
    STATE_FILE,
    JSON.stringify(
      {
        companyId: company.id,
        password,
        emails: Object.fromEntries(
          ["sipho", "thandi", "nomsa", "bongani", "lerato"].map((w) => [
            w,
            mail(w),
          ]),
        ),
        jobs: { geyser: j1, drain, burst, emergency },
        invoices: { paid: i1.id, part: i2.id, overdue: i3.id },
        naidooPortal,
        payToken,
      },
      null,
      2,
    ),
  );

  const failed = results.filter((x) => !x.ok);
  for (const f of failed)
    console.log(`FAIL ${f.day} ${f.step}\n     ${f.note ?? ""}`);
  console.log(
    `\n${results.length - failed.length}/${results.length} steps passed. State: ${STATE_FILE}`,
  );
  if (failed.length) process.exitCode = 1;
}

main()
  .catch((err) => {
    for (const f of results.filter((x) => !x.ok))
      console.log(`FAIL ${f.day} ${f.step}\n     ${f.note ?? ""}`);
    console.error(`Stopped after ${results.length} steps:`, err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
