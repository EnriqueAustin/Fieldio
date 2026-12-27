"use client";

import { Suspense, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Loader2 } from "lucide-react";
import api from "../../../../lib/api";
import { useAuthStore } from "../../../../store/auth";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Label } from "../../../../components/ui/label";
import { HOME_PATH } from "../../../../lib/home-path";

const schema = z
    .object({
        password: z
            .string()
            .min(8, "At least 8 characters")
            .regex(
                /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/,
                "Needs an uppercase letter, a lowercase letter and a digit"
            ),
        confirm: z.string(),
    })
    .refine((v) => v.password === v.confirm, {
        message: "Passwords do not match",
        path: ["confirm"],
    });

type Form = z.infer<typeof schema>;

function AcceptInviteForm() {
    const router = useRouter();
    const token = useSearchParams().get("token") ?? "";
    const login = useAuthStore((s) => s.login);
    const [error, setError] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<Form>({ resolver: zodResolver(schema) });

    const onSubmit = async (data: Form) => {
        try {
            setError(null);
            const response = await api.post("/auth/accept-invite", { token, password: data.password });
            const { user, accessToken } = response.data.data;
            login(user, accessToken);
            // Same as the login page: technicians need a full reload so the
            // offline cache wires up for their role.
            if (user?.role === "TECHNICIAN") {
                window.location.assign(HOME_PATH);
            } else {
                router.push(HOME_PATH);
            }
        } catch (err: any) {
            setError(err.response?.data?.message || "Could not set up your account. Try again.");
        }
    };

    if (!token) {
        return (
            <div className="space-y-6">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight">Link not valid</h1>
                    <p className="mt-1.5 text-sm text-muted-foreground">
                        This invite link is missing its token. Ask your administrator to send a new invite.
                    </p>
                </div>
                <Link href="/login" className="text-sm font-medium text-foreground hover:underline">
                    Go to sign in
                </Link>
            </div>
        );
    }

    return (
        <div className="space-y-8">
            <div>
                <h1 className="text-2xl font-semibold tracking-tight">Set up your account</h1>
                <p className="mt-1.5 text-sm text-muted-foreground">
                    Choose a password to finish joining your team on Fieldio.
                </p>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
                <div className="space-y-1.5">
                    <Label htmlFor="password">Password</Label>
                    <Input
                        id="password"
                        type="password"
                        autoComplete="new-password"
                        {...register("password")}
                    />
                    {errors.password && (
                        <p className="text-xs text-destructive">{errors.password.message}</p>
                    )}
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor="confirm">Confirm password</Label>
                    <Input
                        id="confirm"
                        type="password"
                        autoComplete="new-password"
                        {...register("confirm")}
                    />
                    {errors.confirm && (
                        <p className="text-xs text-destructive">{errors.confirm.message}</p>
                    )}
                </div>

                {error && (
                    <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{error}</span>
                    </div>
                )}

                <Button
                    type="submit"
                    className="h-10 w-full bg-slate-900 hover:bg-slate-800"
                    disabled={isSubmitting}
                >
                    {isSubmitting ? (
                        <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Setting up…
                        </>
                    ) : (
                        "Create password and sign in"
                    )}
                </Button>
            </form>

            <p className="text-center text-sm text-muted-foreground">
                Already set a password?{" "}
                <Link href="/login" className="font-medium text-foreground hover:underline">
                    Sign in
                </Link>
            </p>
        </div>
    );
}

export default function AcceptInvitePage() {
    return (
        <Suspense fallback={<div className="h-40 animate-pulse rounded-lg bg-slate-100" />}>
            <AcceptInviteForm />
        </Suspense>
    );
}
