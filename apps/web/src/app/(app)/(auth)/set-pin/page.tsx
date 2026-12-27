"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import api from "../../../../lib/api";
import { rememberLoginMethod } from "../../../../lib/login-method";
import { useAuthStore } from "../../../../store/auth";
import { FormError } from "../../../../components/auth/form-error";
import { PIN_LENGTH, PinInput } from "../../../../components/auth/pin-input";
import { Button } from "../../../../components/ui/button";
import { Label } from "../../../../components/ui/label";
import { HOME_PATH } from "../../../../lib/home-path";

function SetPinForm() {
    const token = useSearchParams().get("token") ?? "";
    const login = useAuthStore((s) => s.login);
    const [pin, setPin] = useState("");
    const [confirm, setConfirm] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (!/^\d{6}$/.test(pin)) return setError(`The PIN must be ${PIN_LENGTH} digits`);
        if (pin !== confirm) return setError("The two PINs are not the same");
        setError(null);
        setBusy(true);
        try {
            const res = await api.post("/auth/set-pin", { token, pin });
            login(res.data.data.user, res.data.data.accessToken);
            rememberLoginMethod("phone");
            // Full reload so the offline cache wires up for a technician.
            window.location.assign(HOME_PATH);
        } catch (err: any) {
            setBusy(false);
            setError(err.response?.data?.message || "Could not save your PIN. Check your signal and try again.");
        }
    };

    if (!token) {
        return (
            <div className="space-y-6">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight">Link not valid</h1>
                    <p className="mt-1.5 text-sm text-muted-foreground">
                        Part of this link is missing. Ask your office to send a new one.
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
                <h1 className="text-2xl font-semibold tracking-tight">Choose your PIN</h1>
                <p className="mt-1.5 text-sm text-muted-foreground">
                    From now on you sign in with your cellphone number and this 6-digit PIN.
                </p>
            </div>

            <form onSubmit={submit} className="space-y-5">
                <div className="space-y-1.5">
                    <Label htmlFor="pin">New PIN</Label>
                    <PinInput id="pin" autoComplete="new-password" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="confirm">Same PIN again</Label>
                    <PinInput id="confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </div>
                <FormError message={error} />
                <Button type="submit" className="h-12 w-full bg-slate-900 hover:bg-slate-800" disabled={busy}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {busy ? "Saving…" : "Save PIN and sign in"}
                </Button>
            </form>

            <p className="text-center text-sm text-muted-foreground">
                Already have a PIN?{" "}
                <Link href="/login" className="font-medium text-foreground hover:underline">
                    Sign in
                </Link>
            </p>
        </div>
    );
}

export default function SetPinPage() {
    return (
        <Suspense fallback={<div className="h-40 animate-pulse rounded-lg bg-slate-100" />}>
            <SetPinForm />
        </Suspense>
    );
}
