"use client";

import { useEffect, useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

export interface PinLink {
    name: string;
    link: string;
    phone: string;
    whatsappUrl: string;
    expiresInDays: number;
}

export function PinLinkDialog({ link, onClose }: { link: PinLink | null; onClose: () => void }) {
    const [copied, setCopied] = useState(false);
    useEffect(() => setCopied(false), [link]);

    const copy = async () => {
        await navigator.clipboard.writeText(link!.link);
        setCopied(true);
    };

    return (
        <Dialog open={!!link} onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                {link && (
                    <>
                        <DialogHeader>
                            <DialogTitle>Send {link.name} their PIN link</DialogTitle>
                            <DialogDescription>
                                They open it on their phone and choose a PIN. It works once and expires in{" "}
                                {link.expiresInDays === 1 ? "24 hours" : `${link.expiresInDays} days`}.
                            </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-3">
                            <Button asChild className="h-11 w-full">
                                <a href={link.whatsappUrl} target="_blank" rel="noreferrer">
                                    <MessageCircle className="mr-2 h-4 w-4" /> Send on WhatsApp to {link.phone}
                                </a>
                            </Button>
                            <div className="flex gap-2">
                                <Input readOnly value={link.link} aria-label="PIN link" onFocus={(e) => e.target.select()} />
                                <Button type="button" variant="outline" onClick={copy} className="shrink-0">
                                    {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                                    {copied ? "Copied" : "Copy"}
                                </Button>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                Only send it to them: anyone who opens it can sign in as {link.name}.
                            </p>
                        </div>
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}
