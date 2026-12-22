"use client";

import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { Input } from "../ui/input";
import { cn } from "../../lib/utils";

export const PIN_LENGTH = 6;

/** Six-digit PIN box: hidden digits with the phone's number pad. */
export const PinInput = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<typeof Input>>(
    ({ className, ...props }, ref) => (
        <Input
            ref={ref}
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={PIN_LENGTH}
            className={cn("h-12 text-lg tracking-[0.4em]", className)}
            {...props}
        />
    ),
);
PinInput.displayName = "PinInput";
