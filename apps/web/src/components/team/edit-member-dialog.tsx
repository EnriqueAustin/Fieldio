"use client";

import { useEffect, useState, type FormEvent } from "react";
import api, { ensureFreshSession } from "../../lib/api";
import { apiMessage, displayName } from "../../lib/utils";
import { useAuthStore } from "../../store/auth";
import { FormError } from "../auth/form-error";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

interface Member {
    id: string;
    email: string | null;
    phone?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    role: string;
    status: string;
    worksInField?: boolean;
}

interface Props {
    user: Member | null;
    onClose: () => void;
    onSaved: () => void;
}

export function EditMemberDialog({ user, onClose, onSaved }: Props) {
    const me = useAuthStore((s) => s.user);
    const [form, setForm] = useState({ firstName: "", lastName: "", phone: "", email: "", worksInField: false });
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!user) return;
        setError(null);
        setForm({
            firstName: user.firstName ?? "",
            lastName: user.lastName ?? "",
            phone: user.phone ?? "",
            email: "",
            worksInField: Boolean(user.worksInField),
        });
    }, [user]);

    if (!user) return null;
    const isTech = user.role === "TECHNICIAN";
    const isMe = user.id === me?.id;
    const inactive = user.status === "INACTIVE";

    const patch = async (body: object) => {
        setBusy(true);
        setError(null);
        try {
            await api.patch(`/users/${user.id}`, body);
            // Picks up the new "switch view" option without signing in again.
            if (isMe) await ensureFreshSession(useAuthStore.getState().accessToken);
            onSaved();
        } catch (e) {
            setError(apiMessage(e, "Could not save. Try again."));
        } finally {
            setBusy(false);
        }
    };

    const save = (e: FormEvent) => {
        e.preventDefault();
        const phone = form.phone.trim() || null;
        void patch({
            firstName: form.firstName.trim(),
            lastName: form.lastName.trim(),
            ...(isTech && phone !== (user.phone ?? null) ? { phone } : {}),
            ...(!user.email && form.email.trim() ? { email: form.email.trim() } : {}),
            ...(!isTech ? { worksInField: form.worksInField } : {}),
        });
    };

    const toggleActive = () => {
        if (!inactive && !window.confirm(`Deactivate ${displayName(user)}? They are signed out and can't sign in. Their jobs and history stay.`)) return;
        void patch({ status: inactive ? "ACTIVE" : "INACTIVE" });
    };

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Edit {displayName(user)}</DialogTitle>
                    <DialogDescription>{user.email ?? "Signs in with a cellphone number and PIN."}</DialogDescription>
                </DialogHeader>
                <form onSubmit={save} className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <Label htmlFor="editFirstName">First name</Label>
                            <Input id="editFirstName" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="editLastName">Last name</Label>
                            <Input id="editLastName" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
                        </div>
                    </div>
                    {isTech && (
                        <div className="space-y-2">
                            <Label htmlFor="editPhone">Cellphone number for signing in</Label>
                            <Input id="editPhone" type="tel" placeholder="082 123 4567" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                            <p className="text-xs text-muted-foreground">After you save it, use PIN link to send them a link to choose a PIN.</p>
                        </div>
                    )}
                    {!user.email && (
                        <div className="space-y-2">
                            <Label htmlFor="editEmail">Email (optional)</Label>
                            <Input id="editEmail" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                        </div>
                    )}
                    {!isTech && (
                        <label className="flex cursor-pointer items-start gap-2 text-sm">
                            <input
                                type="checkbox"
                                checked={form.worksInField}
                                onChange={(e) => setForm({ ...form, worksInField: e.target.checked })}
                                className="mt-0.5 h-4 w-4 accent-slate-900"
                            />
                            <span>
                                <span className="block font-medium">Also does jobs</span>
                                <span className="block text-xs text-muted-foreground">Can be given jobs and switch to the technician view</span>
                            </span>
                        </label>
                    )}
                    <FormError message={error} />
                    <div className="flex items-center justify-between gap-2">
                        {isMe ? <span /> : (
                            <Button type="button" variant="ghost" disabled={busy} onClick={toggleActive} className={inactive ? "" : "text-rose-700"}>
                                {inactive ? "Reactivate" : "Deactivate"}
                            </Button>
                        )}
                        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
