"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import api from "../../lib/api";
import { useAuthStore } from "../../store/auth";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { FormError } from "./form-error";
import { PinInput } from "./pin-input";
import { HOME_PATH } from "../../lib/home-path";

export function PhoneLoginForm() {
    const login = useAuthStore((s) => s.login);
    const [phone, setPhone] = useState("");
    const [pin, setPin] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (!phone.trim() || !pin) return setError("Enter your cellphone number and PIN");
        setError(null);
        setBusy(true);
        try {
            const res = await api.post("/auth/login-pin", { phone, pin });
            login(res.data.data.user, res.data.data.accessToken);
            // Full reload so the offline cache wires up for a technician.
            window.location.assign(HOME_PATH);
        } catch (err: any) {
            setBusy(false);
            setPin("");
            setError(err.response?.data?.message || "Could not sign in. Check your signal and try again.");
        }
    };

    return (
        <form onSubmit={submit} className="space-y-5">
            <div className="space-y-1.5">
                <Label htmlFor="phone">Cellphone number</Label>
                <Input
                    id="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="username"
                    placeholder="082 123 4567"
                    className="h-12 text-lg"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                />
            </div>
            <div className="space-y-1.5">
                <Label htmlFor="pin">PIN</Label>
                <PinInput id="pin" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} />
                <p className="text-xs text-muted-foreground">Forgot it? Ask your office to send you a new PIN link.</p>
            </div>
            <FormError message={error} />
            <Button type="submit" className="h-12 w-full bg-slate-900 hover:bg-slate-800" disabled={busy}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {busy ? "Signing in…" : "Sign in"}
            </Button>
        </form>
    );
}
