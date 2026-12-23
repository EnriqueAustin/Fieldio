"use client";

import { useQuery } from "@tanstack/react-query";
import api from "./api";
import { useAuthStore } from "../store/auth";

export interface CompanyPlan {
    readOnly: boolean;
    // Left out for technicians.
    status?: "TRIAL" | "PAID" | "UNPAID";
    planName?: string | null;
    contact?: { email: string | null; phone: string | null };
    trialEndsAt?: string | null;
    userLimit?: number | null;
    usersActive?: number;
}

export const COMPANY_PLAN_KEY = ["company-plan"];

export function useCompanyPlan() {
    const role = useAuthStore((s) => s.user?.role);
    return useQuery<CompanyPlan>({
        queryKey: [...COMPANY_PLAN_KEY, role === "TECHNICIAN" ? "field" : "office"],
        queryFn: () => api.get("/company/plan").then((r) => r.data.data),
        enabled: !!role,
        staleTime: 0,
        refetchInterval: 5 * 60_000,
        refetchOnWindowFocus: true,
    });
}
