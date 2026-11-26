"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import api from "../../lib/api";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";

const MAX_W = 600;
const MAX_H = 200;
const MAX_BYTES = 250 * 1024;

/** Resize to fit 600x200 and encode as a data URL (PNG keeps transparency). */
async function toLogoDataUrl(file: File): Promise<string> {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("That file isn't an image we can read."));
            el.src = url;
        });
        const scale = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("This browser can't process images.");
        const png = file.type === "image/png" || file.type === "image/svg+xml" || file.type === "image/webp";
        if (!png) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let out = canvas.toDataURL(png ? "image/png" : "image/jpeg", 0.9);
        // A busy PNG can still be big: fall back to JPEG on white.
        if (out.length * 0.75 > MAX_BYTES && png) {
            const flat = document.createElement("canvas");
            flat.width = canvas.width;
            flat.height = canvas.height;
            const f = flat.getContext("2d")!;
            f.fillStyle = "#ffffff";
            f.fillRect(0, 0, flat.width, flat.height);
            f.drawImage(canvas, 0, 0);
            out = flat.toDataURL("image/jpeg", 0.85);
        }
        if (out.length * 0.75 > MAX_BYTES) throw new Error("That logo is too detailed. Try a simpler or smaller file.");
        return out;
    } finally {
        URL.revokeObjectURL(url);
    }
}

/**
 * Company logo, shown on certificates (CoC), invoices and job summaries.
 * Saved on its own so it never fights the main settings form.
 */
export function CompanyLogoCard() {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [current, setCurrent] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        api.get("/company/me")
            .then((r) => setCurrent(r.data?.data?.company?.settings?.branding?.logoDataUrl ?? null))
            .catch(() => undefined);
    }, []);

    const save = async (logoDataUrl: string | null) => {
        setBusy(true);
        setMessage(null);
        try {
            await api.patch("/company/me", { settings: { branding: { logoDataUrl } } });
            setCurrent(logoDataUrl);
            setMessage({ ok: true, text: logoDataUrl ? "Logo saved." : "Logo removed." });
        } catch (err: any) {
            setMessage({ ok: false, text: err?.response?.data?.message ?? "Could not save the logo." });
        } finally {
            setBusy(false);
        }
    };

    const onPick = async (file: File | undefined) => {
        if (!file) return;
        try {
            setBusy(true);
            const dataUrl = await toLogoDataUrl(file);
            await save(dataUrl);
        } catch (err: any) {
            setMessage({ ok: false, text: err?.message ?? "Could not read that image." });
            setBusy(false);
        } finally {
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    return (
        <Card className="surface-card">
            <CardHeader>
                <CardTitle>Logo</CardTitle>
                <CardDescription>Printed on certificates (CoC), invoices and job summaries your customers get.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div className="flex h-24 w-56 shrink-0 items-center justify-center rounded-lg border border-dashed bg-white p-2">
                    {current ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={current} alt="Company logo" className="max-h-full max-w-full object-contain" />
                    ) : (
                        <span className="text-xs text-muted-foreground">No logo yet</span>
                    )}
                </div>
                <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                        <input
                            ref={inputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={(e) => void onPick(e.target.files?.[0])}
                        />
                        <Button type="button" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}>
                            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-2 h-4 w-4" />}
                            {current ? "Replace logo" : "Upload logo"}
                        </Button>
                        {current && (
                            <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(null)}>
                                <Trash2 className="mr-2 h-4 w-4" /> Remove
                            </Button>
                        )}
                    </div>
                    <p className="text-xs text-muted-foreground">PNG or JPEG works best. It&apos;s resized automatically.</p>
                    {message && (
                        <p className={`text-xs ${message.ok ? "text-emerald-700" : "text-rose-600"}`}>{message.text}</p>
                    )}
                </div>
            </CardContent>
        </Card>
    );
}
