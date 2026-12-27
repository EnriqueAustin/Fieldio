"use client";

import { useEffect, useState } from "react";
import { EmailLoginForm } from "../../../../components/auth/email-login-form";
import { PhoneLoginForm } from "../../../../components/auth/phone-login-form";
import { rememberLoginMethod, rememberedLoginMethod, type LoginMethod } from "../../../../lib/login-method";
import { cn } from "../../../../lib/utils";

const METHODS = [
    { key: "email", label: "Email" },
    { key: "phone", label: "Cellphone and PIN" },
] as const;

export default function LoginPage() {
    const [method, setMethod] = useState<LoginMethod>("email");

    useEffect(() => {
        setMethod(rememberedLoginMethod());
    }, []);
    const chooseMethod = (next: LoginMethod) => {
        setMethod(next);
        rememberLoginMethod(next);
    };

    return (
        <div className="space-y-8">
            <div>
                <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
                <p className="mt-1.5 text-sm text-muted-foreground">
                    Sign in to your Fieldio workspace.
                </p>
            </div>

            <div role="group" aria-label="How do you sign in?" className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                {METHODS.map(({ key, label }) => (
                    <button
                        key={key}
                        type="button"
                        aria-pressed={method === key}
                        onClick={() => chooseMethod(key)}
                        className={cn(
                            "min-h-11 rounded-md px-2 text-sm font-medium transition",
                            method === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {method === "phone" ? <PhoneLoginForm /> : <EmailLoginForm />}
        </div>
    );
}
