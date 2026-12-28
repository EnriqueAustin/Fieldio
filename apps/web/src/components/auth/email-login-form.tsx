"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2 } from "lucide-react";
import api from "../../lib/api";
import { useAuthStore } from "../../store/auth";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { HOME_PATH } from "../../lib/home-path";

const loginSchema = z.object({
    email: z.string().email("Invalid email address"),
    password: z.string().min(1, "Password is required"),
    code: z.string().optional(),
});

type LoginForm = z.infer<typeof loginSchema>;

export function EmailLoginForm() {
    const router = useRouter();
    const login = useAuthStore((s) => s.login);
    const [error, setError] = useState<string | null>(null);
    const [needsCode, setNeedsCode] = useState(false);
    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

    const onSubmit = async (data: LoginForm) => {
        try {
            setError(null);
            const response = await api.post("/auth/login", data);
            if (response.data.data.twoFactorRequired) {
                setNeedsCode(true);
                return;
            }
            const { user, accessToken } = response.data.data;
            login(user, accessToken);
            // Technicians depend on the on-device offline cache + mutation queue,
            // which the root Providers wire up at mount from the user's role. A
            // soft router.push keeps the already-mounted (role-less/office-mode)
            // query client, so the persister never switches on for this session.
            // Hard-navigate so the app remounts and the technician persister wires
            // up cleanly. Office users keep fast SPA navigation.
            if (user?.role === "TECHNICIAN") {
                window.location.assign(HOME_PATH);
            } else {
                router.push(HOME_PATH);
            }
        } catch (err: any) {
            setError(err.response?.data?.message || "Login failed");
        }
    };

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                    id="email"
                    type="email"
                    placeholder="you@company.com"
                    autoComplete="email"
                    {...register("email")}
                />
                {errors.email && (
                    <p className="text-xs text-destructive">{errors.email.message}</p>
                )}
            </div>

            <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                    <Label htmlFor="password">Password</Label>
                    <Link
                        href="/forgot-password"
                        className="text-xs text-muted-foreground hover:text-foreground"
                    >
                        Forgot?
                    </Link>
                </div>
                <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    {...register("password")}
                />
                {errors.password && (
                    <p className="text-xs text-destructive">{errors.password.message}</p>
                )}
            </div>

            {needsCode && (
                <div className="space-y-1.5">
                    <Label htmlFor="code">Sign-in code</Label>
                    <Input id="code" autoComplete="one-time-code" autoFocus {...register("code")} />
                    <p className="text-xs text-muted-foreground">
                        From your authenticator app, or one of your recovery codes.
                    </p>
                </div>
            )}

            {error && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                    <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>{error}</span>
                </div>
            )}

            <Button
                type="submit"
                className="w-full h-10 bg-slate-900 hover:bg-slate-800"
                disabled={isSubmitting}
            >
                {isSubmitting ? (
                    <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Signing in…
                    </>
                ) : (
                    "Sign in"
                )}
            </Button>
        </form>
    );
}
