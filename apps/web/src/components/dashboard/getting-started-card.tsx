"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle, X } from "lucide-react";
import api from "../../lib/api";
import { useAuthStore } from "../../store/auth";
import { cn } from "../../lib/utils";
import { StarterPackPicker } from "../settings/starter-pack-picker";

type Step = {
  key: string;
  label: string;
  hint: string;
  href: string;
  done: boolean;
};

const DISMISS_KEY = (companyId: string) =>
  `fieldio.gettingStarted.dismissed.${companyId}`;

const settled = <T,>(r: PromiseSettledResult<T>): T | null =>
  r.status === "fulfilled" ? r.value : null;

async function loadSteps(): Promise<Step[]> {
  const [company, users, jobTypes, forms, priceBook, customers] =
    await Promise.allSettled([
      api.get("/company/me").then((r) => r.data?.data?.company?.settings ?? {}),
      api.get("/users").then((r) => (r.data?.data?.users ?? []) as unknown[]),
      api
        .get("/job-templates")
        .then((r) => (r.data?.data?.templates ?? []) as unknown[]),
      api
        .get("/digital-forms/templates")
        .then(
          (r) =>
            (r.data?.data?.templates ?? []) as Array<{
              schema?: { requiresCoc?: boolean };
            }>,
        ),
      api
        .get("/price-book?limit=1")
        .then((r) => ({
          total: Number(r.data?.data?.count ?? 0),
          guide: Number(r.data?.data?.guidePriceCount ?? 0),
        })),
      api
        .get("/customers?limit=1&includeArchived=true")
        .then((r) => Number(r.data?.data?.total ?? 0)),
    ]);

  const settings = settled(company) ?? {};
  const contact = settings.contact ?? {};
  const billing = settings.billing ?? {};
  const prices = settled(priceBook) ?? { total: 0, guide: 0 };
  const hasCoc = (settled(forms) ?? []).some(
    (f) => f?.schema?.requiresCoc === true,
  );

  return [
    {
      key: "company",
      label: "Company details",
      hint: "Phone, address and, if you are registered, your VAT number",
      href: "/settings/company",
      done: Boolean(contact.phone && contact.address),
    },
    {
      key: "bank",
      label: "Bank details",
      hint: "So invoices show where to pay by EFT",
      href: "/settings/company#bank",
      done: Boolean(billing.eftDetails?.accountNumber),
    },
    {
      key: "logo",
      label: "Logo",
      hint: "Shown on quotes, invoices and certificates",
      href: "/settings/company#logo",
      done: Boolean(settings.branding?.logoDataUrl),
    },
    {
      key: "team",
      label: "Add your team",
      hint: "Invite your technicians and office staff",
      href: "/settings/users",
      done: (settled(users) ?? []).length > 1,
    },
    {
      key: "jobTypes",
      label: "Job types and CoC form",
      hint: "Job types carry the checklist; a CoC form can be required to complete them",
      href: "/job-templates",
      done: (settled(jobTypes) ?? []).length > 0 && hasCoc,
    },
    {
      key: "priceBook",
      label: "Price book",
      hint:
        prices.guide > 0
          ? `${prices.guide} ${prices.guide === 1 ? "item still has its" : "items still have their"} starter pack guide price`
          : "Your own parts and labour rates",
      href: "/settings/price-book",
      done: prices.total > prices.guide,
    },
    {
      key: "customer",
      label: "First customer",
      hint: "Add a customer to quote or book a job",
      href: "/customers/new",
      done: (settled(customers) ?? 0) > 0,
    },
  ];
}

/** Owner's set-up checklist on the office home. Ticks itself off from real data. */
export function GettingStartedCard() {
  const user = useAuthStore((s) => s.user);
  const companyId = user?.companyId ?? "";
  const isAdmin = user?.role === "ADMIN";
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (!companyId) return;
    setDismissed(window.localStorage.getItem(DISMISS_KEY(companyId)) === "1");
  }, [companyId]);

  const { data: steps } = useQuery({
    queryKey: ["getting-started", companyId],
    queryFn: loadSteps,
    enabled: isAdmin && !dismissed && !!companyId,
    staleTime: 60_000,
  });

  if (!isAdmin || dismissed || !steps) return null;
  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) return null;

  const dismiss = () => {
    window.localStorage.setItem(DISMISS_KEY(companyId), "1");
    setDismissed(true);
  };

  return (
    <section
      aria-labelledby="getting-started-title"
      className="surface-card p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="getting-started-title" className="font-semibold">
            Get set up
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {doneCount} of {steps.length} done. Finish these before your first
            job goes out.
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Hide the set-up checklist"
          className="rounded p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={doneCount}
        aria-label="Set-up progress"
      >
        <div
          className="h-full rounded-full bg-emerald-500"
          style={{ width: `${(doneCount / steps.length) * 100}%` }}
        />
      </div>
      {!steps.find((s) => s.key === "jobTypes")?.done && (
        <div className="mt-5 border-b border-border pb-5">
          <p className="mb-3 text-sm font-medium">
            Start with a ready-made pack for your trade
          </p>
          <StarterPackPicker />
        </div>
      )}
      <ul className="mt-4 grid gap-1 sm:grid-cols-2">
        {steps.map((step) => (
          <li key={step.key}>
            <Link
              href={step.href}
              className={cn(
                "flex min-h-11 items-start gap-3 rounded-lg p-2 transition hover:bg-slate-50",
                step.done && "text-muted-foreground",
              )}
            >
              {step.done ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500"
                  aria-label="Done"
                />
              ) : (
                <Circle
                  className="mt-0.5 h-5 w-5 shrink-0 text-slate-300"
                  aria-label="Not done"
                />
              )}
              <span className="min-w-0">
                <span
                  className={cn(
                    "block text-sm font-medium",
                    step.done && "line-through",
                  )}
                >
                  {step.label}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {step.hint}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
