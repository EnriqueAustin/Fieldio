"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { OFFLINE_KEYS } from "../../../lib/offline-mutations";
import { refusedToast } from "./field-send";

/** Internal note drafting + offline-queued save. */
export function useJobNotes() {
    const [noteDraft, setNoteDraft] = useState("");

    const noteMutation = useMutation<unknown, any, { jobId: string; message: string }>({
        mutationKey: OFFLINE_KEYS.note,
        onError: refusedToast("Note not saved", "Your note could not be added."),
    });

    const saveNote = (jobId: string) => {
        const message = noteDraft.trim();
        if (!message) return;
        noteMutation.mutate({ jobId, message });
        setNoteDraft("");
    };

    const reset = () => setNoteDraft("");

    return { noteDraft, setNoteDraft, saveNote, reset };
}
