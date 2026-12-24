"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2, ShieldCheck } from "lucide-react";
import api from "../../lib/api";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

interface Status {
    enabled: boolean;
    recoveryCodesLeft: number;
}

interface Setup {
    secret: string;
    otpauthUrl: string;
}

const QUERY_KEY = ["two-factor-status"];
const primary = "bg-slate-900 hover:bg-slate-800";

export function TwoFactorCard() {
    const qc = useQueryClient();
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    const [setup, setSetup] = useState<Setup | null>(null);
    const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

    const status = useQuery({
        queryKey: QUERY_KEY,
        queryFn: () => api.get("/auth/two-factor").then((r) => r.data.data as Status),
    });

    const clear = () => {
        setPassword("");
        setCode("");
    };

    const start = useMutation({
        meta: { inlineError: true },
        mutationFn: () => api.post("/auth/two-factor/setup", { password }).then((r) => r.data.data as Setup),
        onSuccess: (data) => {
            setSetup(data);
            clear();
        },
    });
    const enable = useMutation({
        meta: { inlineError: true },
        mutationFn: () =>
            api.post("/auth/two-factor/enable", { code }).then((r) => r.data.data.recoveryCodes as string[]),
        onSuccess: (codes) => {
            setRecoveryCodes(codes);
            setSetup(null);
            clear();
            void qc.invalidateQueries({ queryKey: QUERY_KEY });
        },
    });
    const disable = useMutation({
        meta: { inlineError: true },
        mutationFn: () => api.post("/auth/two-factor/disable", { password, code }),
        onSuccess: () => {
            setRecoveryCodes(null);
            clear();
            void qc.invalidateQueries({ queryKey: QUERY_KEY });
        },
    });

    const active = status.data?.enabled ? disable : setup ? enable : start;
    const error = active.error as { response?: { data?: { message?: string } } } | null;

    const passwordField = (
        <div className="space-y-1.5">
            <Label htmlFor="twoFactorPassword">Your password</Label>
            <Input
                id="twoFactorPassword"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
            />
        </div>
    );
    const codeField = (label: string) => (
        <div className="space-y-1.5">
            <Label htmlFor="twoFactorCode">{label}</Label>
            <Input
                id="twoFactorCode"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
            />
        </div>
    );
    const submit = (label: string, ready: boolean) => (
        <Button type="submit" className={primary} disabled={!ready || active.isPending}>
            {active.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {label}
        </Button>
    );

    return (
        <div className="surface-card p-6">
            <div className="flex items-center gap-2">
                <div className="icon-tile bg-slate-100 text-slate-600">
                    <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                    <h2 className="font-semibold">Two-step sign-in</h2>
                    <p className="text-xs text-muted-foreground">
                        {status.data?.enabled
                            ? `On. ${status.data.recoveryCodesLeft} recovery codes left.`
                            : "Ask for a code from your phone as well as your password. Recommended for administrators."}
                    </p>
                </div>
            </div>

            {recoveryCodes && (
                <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                    <p className="font-medium">Save these recovery codes now. They won&apos;t be shown again.</p>
                    <p className="mt-1">Each one signs you in once if you lose your phone.</p>
                    <ul className="mt-3 grid gap-1 font-mono text-xs sm:grid-cols-2">
                        {recoveryCodes.map((c) => (
                            <li key={c}>{c}</li>
                        ))}
                    </ul>
                    <Button type="button" variant="outline" className="mt-4" onClick={() => setRecoveryCodes(null)}>
                        I&apos;ve saved them
                    </Button>
                </div>
            )}

            {status.isError && (
                <p className="mt-5 text-sm text-muted-foreground">Could not load this setting. Reload the page to try again.</p>
            )}

            {status.data && !recoveryCodes && (
                <form
                    className="mt-5 space-y-4"
                    onSubmit={(e) => {
                        e.preventDefault();
                        active.mutate();
                    }}
                >
                    {status.data.enabled ? (
                        <>
                            {passwordField}
                            {codeField("Code from your app, or a recovery code")}
                            {submit("Turn off", Boolean(password && code))}
                        </>
                    ) : setup ? (
                        <>
                            <div className="space-y-2 text-sm">
                                <p>Add this key to an authenticator app, such as Google Authenticator.</p>
                                <p className="break-all rounded-lg bg-slate-100 p-3 font-mono text-xs">
                                    {setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}
                                </p>
                                <a href={setup.otpauthUrl} className="text-xs font-medium underline">
                                    On your phone? Open it in your app
                                </a>
                            </div>
                            {codeField("6-digit code from the app")}
                            {submit("Turn on", Boolean(code))}
                        </>
                    ) : (
                        <>
                            {passwordField}
                            {submit("Set up", Boolean(password))}
                        </>
                    )}

                    {error && (
                        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>{error.response?.data?.message ?? "Something went wrong. Try again."}</span>
                        </div>
                    )}
                </form>
            )}
        </div>
    );
}
