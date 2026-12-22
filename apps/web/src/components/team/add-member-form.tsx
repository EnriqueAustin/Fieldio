"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import api from "../../lib/api";
import { apiMessage } from "../../lib/utils";
import { FormError } from "../auth/form-error";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import type { PinLink } from "./pin-link-dialog";

export interface AddedMember {
    user: { id: string; email: string | null; firstName?: string | null; lastName?: string | null };
    invited: boolean;
    inviteSent: boolean;
    pinLink?: Omit<PinLink, "name">;
}

const ROLES = [
    ["TECHNICIAN", "Technician"],
    ["DISPATCHER", "Dispatcher"],
    ["OFFICE", "Office"],
    ["ADMIN", "Admin"],
    ["CSR", "CSR"],
    ["SALES", "Sales"],
    ["ACCOUNTANT", "Accountant"],
] as const;

const METHODS = [
    { value: "pin", label: "Cellphone and PIN", hint: "You send them a link on WhatsApp" },
    { value: "invite", label: "Invite by email", hint: "They choose their own password" },
    { value: "password", label: "Set a password", hint: "You pass it on to them" },
] as const;

const schema = z
    .object({
        firstName: z.string().trim(),
        lastName: z.string().trim(),
        role: z.enum(["ADMIN", "DISPATCHER", "OFFICE", "TECHNICIAN", "CSR", "SALES", "ACCOUNTANT"]),
        method: z.enum(["pin", "invite", "password"]),
        phone: z.string().trim(),
        email: z.string().trim(),
        password: z.string(),
        branchId: z.string(),
        worksInField: z.boolean(),
    })
    .superRefine((v, ctx) => {
        const fail = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
        if (v.method === "pin") {
            if (!v.firstName) fail("firstName", "Add their first name");
            if (!v.phone) fail("phone", "Add their cellphone number");
        } else if (!z.string().email().safeParse(v.email).success) {
            fail("email", "Add a valid email address");
        }
        if (v.method === "password" && v.password.length < 8) fail("password", "At least 8 characters");
    });

type Form = z.infer<typeof schema>;

const SELECT = "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

export function AddMemberForm({
    branches,
    onAdded,
}: {
    branches: { id: string; name: string }[];
    onAdded: (result: AddedMember) => void;
}) {
    const [error, setError] = useState<string | null>(null);
    const {
        register, handleSubmit, watch, setValue, formState: { isSubmitting, errors },
    } = useForm<Form>({
        resolver: zodResolver(schema),
        defaultValues: {
            firstName: "", lastName: "", role: "TECHNICIAN", method: "pin", phone: "", email: "", password: "", branchId: "", worksInField: false,
        },
    });
    const isTech = watch("role") === "TECHNICIAN";
    const method = watch("method");
    const roleField = register("role");

    const onSubmit = async (v: Form) => {
        setError(null);
        try {
            const res = await api.post("/users", {
                firstName: v.firstName || undefined,
                lastName: v.lastName || undefined,
                role: v.role,
                branchId: v.branchId || null,
                worksInField: !isTech && v.worksInField,
                ...(v.method === "pin" ? { phone: v.phone } : { email: v.email }),
                ...(v.method === "password" ? { password: v.password } : {}),
            });
            onAdded({ ...res.data.data, invited: v.method === "invite" });
        } catch (e) {
            setError(apiMessage(e, "Could not add this person. Try again."));
        }
    };

    const problem = (key: keyof Form) =>
        errors[key] && <p className="text-xs text-destructive">{errors[key]?.message}</p>;

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                    <Label htmlFor="firstName">First name</Label>
                    <Input id="firstName" {...register("firstName")} />
                    {problem("firstName")}
                </div>
                <div className="space-y-2">
                    <Label htmlFor="lastName">Last name</Label>
                    <Input id="lastName" {...register("lastName")} />
                </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                    <Label htmlFor="role">Role</Label>
                    <select
                        id="role"
                        {...roleField}
                        onChange={(e) => {
                            void roleField.onChange(e);
                            if (e.target.value !== "TECHNICIAN" && method === "pin") setValue("method", "invite");
                        }}
                        className={SELECT}
                    >
                        {ROLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="branchId">Branch</Label>
                    <select id="branchId" {...register("branchId")} className={SELECT}>
                        <option value="">None</option>
                        {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                </div>
            </div>
            <fieldset className="space-y-2">
                <legend className="text-sm font-medium leading-none">How they sign in</legend>
                <div className="grid gap-2">
                    {METHODS.filter((m) => isTech || m.value !== "pin").map((m) => (
                        <label key={m.value} className="flex cursor-pointer items-start gap-2 rounded-md border border-input p-3 text-sm has-[:checked]:border-foreground">
                            <input type="radio" value={m.value} {...register("method")} className="mt-0.5 h-4 w-4 accent-slate-900" />
                            <span>
                                <span className="block font-medium">{m.label}</span>
                                <span className="block text-xs text-muted-foreground">{m.hint}</span>
                            </span>
                        </label>
                    ))}
                </div>
            </fieldset>
            {method === "pin" ? (
                <div className="space-y-2">
                    <Label htmlFor="phone">Cellphone number</Label>
                    <Input id="phone" type="tel" placeholder="082 123 4567" {...register("phone")} />
                    {problem("phone")}
                </div>
            ) : (
                <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input id="email" type="email" {...register("email")} />
                    {problem("email")}
                </div>
            )}
            {method === "password" && (
                <div className="space-y-2">
                    <Label htmlFor="password">Temporary password</Label>
                    <Input id="password" type="password" autoComplete="new-password" {...register("password")} />
                    {problem("password")}
                </div>
            )}
            {!isTech && (
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                    <input type="checkbox" {...register("worksInField")} className="mt-0.5 h-4 w-4 accent-slate-900" />
                    <span>
                        <span className="block font-medium">Also does jobs</span>
                        <span className="block text-xs text-muted-foreground">Can be given jobs and switch to the technician view</span>
                    </span>
                </label>
            )}
            <FormError message={error} />
            <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting ? "Adding…" : method === "pin" ? "Add and get PIN link" : method === "invite" ? "Send invite" : "Add person"}
            </Button>
        </form>
    );
}
