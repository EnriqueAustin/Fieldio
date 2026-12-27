"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import api from "../../../../../lib/api";
import { useRouter } from "next/navigation";
import { Button } from "../../../../../components/ui/button";
import { Input } from "../../../../../components/ui/input";
import { Label } from "../../../../../components/ui/label";
import { Textarea } from "../../../../../components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../../../../components/ui/card";
import { CUSTOMER_TYPES, paymentTermsError, parsePaymentTerms } from "../../../../../components/customers/customer-fields";

const customerSchema = z.object({
    name: z.string().min(2, "Name is required"),
    email: z.string().trim().email("Enter a full email address, like name@example.co.za").optional().or(z.literal('')),
    phone: z.string().trim().refine((v) => !v || v.replace(/\D/g, "").length >= 9, "Enter a full phone number, like 082 123 4567").optional(),
    customerType: z.enum(["RESIDENTIAL", "COMMERCIAL", "BODY_CORPORATE"]),
    contactPerson: z.string().max(200).optional(),
    paymentTermsDays: z.string().optional().refine((v) => !paymentTermsError(v), "Enter whole days from 0 to 365, or leave empty"),
    // SARS needs these on tax invoices over R5,000. Both optional; a VAT number,
    // if given, is 10 digits starting with 4.
    vatNumber: z
        .string()
        .trim()
        .regex(/^4\d{9}$/, "VAT number must be 10 digits starting with 4")
        .optional()
        .or(z.literal('')),
    billingAddress: z.string().optional(),
    property: z.object({
        addressLine1: z.string().min(3, "Address is required"),
        city: z.string().trim().min(2, "City or town is required"),
        state: z.string().trim(),
        zip: z.string().trim(),
    }),
});

type CustomerForm = z.infer<typeof customerSchema>;

interface PossibleDuplicate {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    status: string;
}

export default function NewCustomerPage() {
    const router = useRouter();
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [duplicates, setDuplicates] = useState<PossibleDuplicate[]>([]);
    const accepted = useRef("");
    const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<CustomerForm>({
        resolver: zodResolver(customerSchema),
        defaultValues: { customerType: "RESIDENTIAL" },
    });

    const onSubmit = async (data: CustomerForm) => {
        setSubmitError(null);
        const identity = JSON.stringify([data.name, data.email, data.phone]);
        if (accepted.current !== identity) {
            // A failed check must not stop the customer from being created.
            const found: PossibleDuplicate[] = await api
                .post("/customers/duplicates", { name: data.name, email: data.email || undefined, phone: data.phone || undefined })
                .then((r) => r.data.data.customers)
                .catch(() => []);
            setDuplicates(found);
            if (found.length > 0) {
                accepted.current = identity;
                return;
            }
        }
        try {
            const res = await api.post("/customers", {
                ...data,
                contactPerson: data.contactPerson?.trim() || undefined,
                paymentTermsDays: parsePaymentTerms(data.paymentTermsDays),
            });
            router.push(`/customers/${res.data.data.customer.id}`);
        } catch (e: any) {
            setSubmitError(e?.response?.data?.message ?? "Could not create the customer. Please try again.");
        }
    };

    return (
        <div className="max-w-2xl mx-auto space-y-6">
            <div>
                <h3 className="text-lg font-medium">New Customer</h3>
                <p className="text-sm text-muted-foreground">
                    Create a new customer profile and add their primary service address.
                </p>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Contact Information</CardTitle>
                    </CardHeader>
                    <CardContent className="grid gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="name">Full Name or Company</Label>
                            <Input id="name" placeholder="John Doe" {...register("name")} />
                            {errors.name && <p className="text-sm text-destructive">{errors.name.message}</p>}
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="customerType">Customer type</Label>
                                <select
                                    id="customerType"
                                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                                    {...register("customerType")}
                                >
                                    {CUSTOMER_TYPES.map((t) => (
                                        <option key={t.value} value={t.value}>{t.label}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="contactPerson">Contact person</Label>
                                <Input id="contactPerson" placeholder="e.g. Mr Pillay, managing agent" {...register("contactPerson")} />
                            </div>
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="email">Email</Label>
                                <Input id="email" type="email" placeholder="john@example.com" {...register("email")} />
                                {errors.email && <p className="text-sm text-destructive">{errors.email.message}</p>}
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="phone">Phone</Label>
                                <Input id="phone" placeholder="082 123 4567" {...register("phone")} />
                                {errors.phone && <p className="text-sm text-destructive">{errors.phone.message}</p>}
                            </div>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Billing</CardTitle>
                        <CardDescription>
                            VAT number and billing address are needed on tax invoices over R5,000. All optional.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="grid gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="paymentTermsDays">Payment terms (days)</Label>
                            <Input id="paymentTermsDays" inputMode="numeric" placeholder="Company default" {...register("paymentTermsDays")} />
                            <p className="text-xs text-muted-foreground">Leave empty to use the company&apos;s default terms. Account customers are often on 30 days.</p>
                            {errors.paymentTermsDays && <p className="text-sm text-destructive">{errors.paymentTermsDays.message}</p>}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="vatNumber">VAT number</Label>
                            <Input id="vatNumber" placeholder="4123456789" {...register("vatNumber")} />
                            {errors.vatNumber && <p className="text-sm text-destructive">{errors.vatNumber.message}</p>}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="billingAddress">Billing address</Label>
                            <Textarea
                                id="billingAddress"
                                rows={3}
                                placeholder="Postal / billing address for invoices"
                                {...register("billingAddress")}
                            />
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Primary Property</CardTitle>
                        <CardDescription>Address where service will be performed.</CardDescription>
                    </CardHeader>
                    <CardContent className="grid gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="address">Address Line 1</Label>
                            <Input id="address" placeholder="123 Main St" {...register("property.addressLine1")} />
                            {errors.property?.addressLine1 && <p className="text-sm text-destructive">{errors.property.addressLine1.message}</p>}
                        </div>
                        <div className="grid grid-cols-3 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="city">City</Label>
                                <Input id="city" placeholder="Johannesburg" {...register("property.city")} />
                                {errors.property?.city && <p className="text-sm text-destructive">{errors.property.city.message}</p>}
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="state">Province</Label>
                                <Input id="state" placeholder="Gauteng" {...register("property.state")} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="zip">Postal Code</Label>
                                <Input id="zip" placeholder="2000" {...register("property.zip")} />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {duplicates.length > 0 && (
                    <div role="alert" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                        <p className="font-medium">
                            {duplicates.length === 1 ? "This customer may already exist" : "These customers may already exist"}
                        </p>
                        <ul className="space-y-1">
                            {duplicates.map((c) => (
                                <li key={c.id} className="break-words">
                                    <Link href={`/customers/${c.id}`} className="font-medium underline">{c.name}</Link>
                                    {[c.phone, c.email, c.status === "ARCHIVED" ? "archived" : null].filter(Boolean).map((d) => ` · ${d}`)}
                                </li>
                            ))}
                        </ul>
                        <p>Open the existing one, or create a second record if this is someone else.</p>
                    </div>
                )}

                {submitError && (
                    <p className="text-sm text-destructive text-right" role="alert">{submitError}</p>
                )}

                <div className="flex justify-end gap-3">
                    <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
                    <Button type="submit" disabled={isSubmitting}>
                        {isSubmitting ? "Creating..." : duplicates.length > 0 ? "Create anyway" : "Create Customer"}
                    </Button>
                </div>
            </form>
        </div>
    );
}

