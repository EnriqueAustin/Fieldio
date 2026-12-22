"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import api from "../../lib/api";
import { useAuthStore } from "../../store/auth";
import { FormError } from "../auth/form-error";
import { PinInput } from "../auth/pin-input";
import { Button } from "../ui/button";
import { Label } from "../ui/label";

const EMPTY = { currentPin: "", newPin: "", confirm: "" };
const FIELDS = [
    { key: "currentPin", label: "Current PIN", autoComplete: "current-password" },
    { key: "newPin", label: "New PIN", autoComplete: "new-password" },
    { key: "confirm", label: "New PIN again", autoComplete: "new-password" },
] as const;

export function ChangePinCard() {
    const [form, setForm] = useState(EMPTY);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const [busy, setBusy] = useState(false);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setSaved(false);
        if (form.newPin !== form.confirm) return setError("The two new PINs are not the same");
        setError(null);
        setBusy(true);
        try {
            const res = await api.post("/auth/change-pin", { currentPin: form.currentPin, newPin: form.newPin });
            const { user, hydrateSession } = useAuthStore.getState();
            if (user) hydrateSession(user, res.data.data.accessToken);
            setForm(EMPTY);
            setSaved(true);
        } catch (err: any) {
            setError(err.response?.data?.message || "Could not change your PIN. Try again.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="surface-card p-6">
            <div className="flex items-center gap-2">
                <div className="icon-tile bg-slate-100 text-slate-600">
                    <KeyRound className="h-5 w-5" />
                </div>
                <div>
                    <h2 className="font-semibold">Change PIN</h2>
                    <p className="text-xs text-muted-foreground">You use it with your cellphone number to sign in.</p>
                </div>
            </div>
            <form onSubmit={submit} className="mt-5 space-y-4">
                {FIELDS.map(({ key, label, autoComplete }) => (
                    <div key={key} className="space-y-1.5">
                        <Label htmlFor={key}>{label}</Label>
                        <PinInput
                            id={key}
                            autoComplete={autoComplete}
                            value={form[key]}
                            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                        />
                    </div>
                ))}
                <FormError message={error} />
                {saved && (
                    <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-700">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>PIN changed. Your other devices are signed out.</span>
                    </div>
                )}
                <Button type="submit" className="bg-slate-900 hover:bg-slate-800" disabled={busy}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {busy ? "Saving…" : "Change PIN"}
                </Button>
            </form>
        </div>
    );
}
