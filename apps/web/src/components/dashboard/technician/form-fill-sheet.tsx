"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, ChevronLeft, Lock, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { SignaturePad } from "./signature-pad";
import { toast } from "../../ui/use-toast";
import { resizeImageForUpload } from "../../../lib/image-resize";
import { getFormPhotoBlob, putFormPhotoBlob } from "../../../lib/offline-db";
import { formDrafts, formPhotoBlobIds, isFormPhotoRef, type FormPhotoRef, type FormRef } from "../../../lib/form-drafts";
import { newClientMutationId, releaseFormPhotos } from "../../../lib/offline-mutations";
import {
    emptyRow,
    firstProblem,
    isBlank,
    limitProblem,
    startingValues,
    todayIn,
    type FormProblem,
    type TableRow,
} from "./form-rules";
import { useCompanySettings } from "./use-company-settings";
import { PASS_FAIL_OPTIONS } from "../../forms/form-schema";
import {
    fieldId,
    getFields,
    getSchema,
    type FormField,
    type FormTemplate,
    type VoidedForm,
} from "./use-forms";

interface FormFillSheetProps {
    /** Whose draft this is: phones are shared. */
    userId: string;
    template: FormTemplate;
    /** Set when this corrects a voided one: its answers are the starting point. */
    voided?: VoidedForm;
    jobId: string;
    /** False when the template is a CoC and the tech lacks canIssueCoC. */
    canSubmit: boolean;
    isSubmitting: boolean;
    /** Resolve `false` when the submission failed and the sheet stays open. */
    onSubmit: (payload: { data: Record<string, unknown>; signatureUrl?: string }) => Promise<boolean> | boolean;
    onClose: () => void;
}

const INPUT = "min-h-[48px] w-full rounded-xl border border-input bg-background px-3.5 text-base";
const DEFAULT_MAX_PHOTOS = 6;
const SAVE_DELAY_MS = 250;
const SHEET = "fixed inset-0 z-[60] flex flex-col bg-background";

interface OpenedDraft {
    values: Record<string, unknown>;
    lostPhotos: number;
}

/** The saved draft, without photos whose bytes are no longer on this phone. */
async function openDraft(form: FormRef, correcting: boolean): Promise<OpenedDraft | null> {
    const draft = await formDrafts.load(form, correcting);
    if (!draft) return null;
    const ids = formPhotoBlobIds(draft.values);
    const found = await Promise.all(ids.map((id) => getFormPhotoBlob(id)));
    const lost = new Set(ids.filter((_, i) => !found[i]));
    const values = Object.fromEntries(
        Object.entries(draft.values).map(([key, v]) => [
            key,
            Array.isArray(v) ? v.filter((item) => !(isFormPhotoRef(item) && lost.has(item.blobId))) : v,
        ])
    );
    return { values, lostPhotos: lost.size };
}

/** Opens the form with what this person had already filled in for this job, if anything. */
export function FormFillSheet(props: FormFillSheetProps) {
    const { userId, jobId, template, voided, onClose } = props;
    const queryClient = useQueryClient();
    const form = useMemo<FormRef>(() => ({ userId, jobId, templateId: template.id }), [userId, jobId, template.id]);
    const correcting = Boolean(voided);
    const [opened, setOpened] = useState<{ draft: OpenedDraft | null; round: number } | null>(null);

    useEffect(() => {
        let current = true;
        openDraft(form, correcting)
            .catch(() => null)
            .then((draft) => {
                if (current) setOpened({ draft, round: 0 });
            });
        return () => {
            current = false;
        };
    }, [form, correcting]);

    if (!opened) {
        return (
            <div className={SHEET}>
                <SheetHeader template={template} onClose={onClose} />
                <p role="status" className="p-4 text-sm text-muted-foreground">
                    Opening form…
                </p>
            </div>
        );
    }

    const startOver = (photoIds: string[]) => {
        void formDrafts
            .clear(form)
            .then((held) => releaseFormPhotos(queryClient, [...held, ...photoIds]))
            .catch(() => undefined);
        setOpened({ draft: null, round: opened.round + 1 });
    };

    return <FormFillBody key={opened.round} {...props} form={form} draft={opened.draft} onStartOver={startOver} />;
}

function SheetHeader({ template, onClose }: { template: FormTemplate; onClose: () => void }) {
    return (
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
            <button
                type="button"
                onClick={onClose}
                className="inline-flex h-11 items-center gap-1 pr-2 text-sm font-medium text-muted-foreground active:scale-95"
            >
                <ChevronLeft className="h-5 w-5" />
                Back
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {getSchema(template).requiresCoc && <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />}
                <h2 className="truncate text-base font-semibold">{template.name}</h2>
            </div>
        </div>
    );
}

/** Full-screen mobile-first form renderer. Touch targets ≥44px, big Submit. */
function FormFillBody({
    template,
    voided,
    jobId,
    form,
    draft,
    canSubmit,
    isSubmitting,
    onSubmit,
    onClose,
    onStartOver,
}: FormFillSheetProps & { form: FormRef; draft: OpenedDraft | null; onStartOver: (photoIds: string[]) => void }) {
    const queryClient = useQueryClient();
    const fields = useMemo(() => getFields(template), [template]);
    const restricted = Boolean(getSchema(template).requiresCoc);
    const correcting = Boolean(voided);
    const { settings } = useCompanySettings();
    const today = todayIn(settings?.regional?.timezone);

    const [values, setValues] = useState<Record<string, unknown>>(() => startingValues(fields, draft?.values ?? voided?.answers));
    const [problem, setProblem] = useState<FormProblem | null>(null);
    const [confirmStartOver, setConfirmStartOver] = useState(false);
    const [previews, setPreviews] = useState<Record<string, string>>({});

    const valuesRef = useRef(values);
    valuesRef.current = values;
    const changedRef = useRef(false);
    // Set once the answers belong to a submission, or were thrown away: from then on this sheet must not save them again.
    const letGoRef = useRef(false);

    const saveNow = useCallback(() => {
        if (!changedRef.current || letGoRef.current) return;
        changedRef.current = false;
        void formDrafts.save(form, valuesRef.current, correcting).catch(() => undefined);
    }, [form, correcting]);

    useEffect(() => {
        if (!changedRef.current) return;
        const timer = setTimeout(saveNow, SAVE_DELAY_MS);
        return () => clearTimeout(timer);
    }, [values, saveNow]);

    // Phones close a background app without warning, so save as soon as it is hidden.
    useEffect(() => {
        window.addEventListener("pagehide", saveNow);
        document.addEventListener("visibilitychange", saveNow);
        return () => {
            window.removeEventListener("pagehide", saveNow);
            document.removeEventListener("visibilitychange", saveNow);
            saveNow();
        };
    }, [saveNow]);

    const previewUrlsRef = useRef<Set<string>>(new Set());
    const showPreview = useCallback((blobId: string, blob: Blob) => {
        const url = URL.createObjectURL(blob);
        previewUrlsRef.current.add(url);
        setPreviews((prev) => ({ ...prev, [blobId]: url }));
    }, []);
    useEffect(() => {
        let current = true;
        const urls = previewUrlsRef.current;
        for (const id of formPhotoBlobIds(valuesRef.current)) {
            void getFormPhotoBlob(id).then((photo) => {
                if (current && photo) showPreview(id, photo.blob);
            });
        }
        return () => {
            current = false;
            urls.forEach((u) => URL.revokeObjectURL(u));
            urls.clear();
        };
    }, [showPreview]);

    const changeValues = (update: (prev: Record<string, unknown>) => Record<string, unknown>) => {
        changedRef.current = true;
        setProblem(null);
        setValues(update);
    };

    const setValue = (id: string, value: unknown) => changeValues((prev) => ({ ...prev, [id]: value }));

    const toggleMulti = (id: string, option: string) =>
        changeValues((prev) => {
            const current = Array.isArray(prev[id]) ? (prev[id] as string[]) : [];
            return {
                ...prev,
                [id]: current.includes(option) ? current.filter((o) => o !== option) : [...current, option],
            };
        });

    const addPhoto = async (id: string, field: FormField, file: File) => {
        const blobId = `formphoto-${newClientMutationId()}`;
        // Same on-device compression as job photos (~300–500KB) before it's queued.
        const resized = await resizeImageForUpload(file);
        try {
            await putFormPhotoBlob(blobId, {
                jobId,
                caption: `${template.name} — ${field.label}`,
                blob: resized,
                fileName: resized.name || `${blobId}.jpg`,
                createdAt: Date.now(),
            });
        } catch (err) {
            const name = (err as { name?: string } | null)?.name;
            toast({
                title: name === "QuotaExceededError" ? "Storage full — photo not saved" : "Couldn't save photo",
                description: "Reconnect to sync queued work, then try again.",
                variant: "destructive",
            });
            return;
        }
        showPreview(blobId, resized);
        changeValues((prev) => ({
            ...prev,
            [id]: [...((prev[id] as FormPhotoRef[] | undefined) ?? []), { blobId }],
        }));
    };

    const removePhoto = (id: string, blobId: string) => {
        void releaseFormPhotos(queryClient, [blobId]);
        changeValues((prev) => ({
            ...prev,
            [id]: ((prev[id] as FormPhotoRef[] | undefined) ?? []).filter((p) => p.blobId !== blobId),
        }));
    };

    const handleSubmit = async () => {
        if (!canSubmit) return;
        const found = firstProblem(fields, values, today);
        if (found) {
            setProblem(found);
            toast({ title: found.message, variant: "destructive" });
            document.getElementById(`form-field-${found.fieldId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
            return;
        }

        // Shape answers for the queue: photos travel as blob references (the bytes
        // stay in IndexedDB and upload on replay); blank table rows are dropped.
        const data: Record<string, unknown> = {};
        fields.forEach((f, i) => {
            if (f.type === "section") return;
            const id = fieldId(f, i);
            const v = values[id];
            if (f.type === "photo") {
                data[id] = v ?? [];
            } else if (f.type === "table") {
                const columns = f.columns ?? [];
                data[id] = ((v as TableRow[] | undefined) ?? []).filter((r) => columns.some((c) => !isBlank(r[c.key])));
            } else {
                data[id] = v;
            }
        });

        // A signature field doubles as the submission's signatureUrl.
        const sigIndex = fields.findIndex((f) => f.type === "signature");
        const signatureUrl = sigIndex >= 0 ? (values[fieldId(fields[sigIndex], sigIndex)] as string) || undefined : undefined;
        // The draft stays until the submission is accepted or queued, so a phone that dies now loses nothing.
        saveNow();
        letGoRef.current = true;
        const ok = await onSubmit({ data, signatureUrl });
        if (!ok) {
            letGoRef.current = false;
            saveNow();
        }
    };

    return (
        <div className={SHEET}>
            <SheetHeader template={template} onClose={onClose} />

            {/* Fields */}
            <div className="flex-1 overflow-y-auto px-4 py-4 pb-28">
                {template.description && (
                    <p className="mb-4 text-sm text-muted-foreground">{template.description}</p>
                )}

                {draft && (
                    <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900" role="status">
                        <div className="flex items-center justify-between gap-3">
                            <span className="font-medium">{confirmStartOver ? "Clear everything filled in?" : "Draft restored"}</span>
                            <span className="flex shrink-0 gap-1">
                                {confirmStartOver && (
                                    <button
                                        type="button"
                                        onClick={() => setConfirmStartOver(false)}
                                        className="min-h-[44px] rounded-lg px-3 font-medium"
                                    >
                                        Keep
                                    </button>
                                )}
                                <button
                                    type="button"
                                    disabled={isSubmitting}
                                    onClick={() => {
                                        if (!confirmStartOver) return setConfirmStartOver(true);
                                        letGoRef.current = true;
                                        onStartOver(formPhotoBlobIds(values));
                                    }}
                                    className={`min-h-[44px] rounded-lg px-3 font-semibold ${confirmStartOver ? "text-rose-700" : "underline underline-offset-2"}`}
                                >
                                    {confirmStartOver ? "Clear" : "Start over"}
                                </button>
                            </span>
                        </div>
                        {draft.lostPhotos > 0 && (
                            <p className="mt-1">
                                {draft.lostPhotos === 1 ? "1 photo is" : `${draft.lostPhotos} photos are`} no longer on this phone. Please take{" "}
                                {draft.lostPhotos === 1 ? "it" : "them"} again.
                            </p>
                        )}
                    </div>
                )}

                {voided && (
                    <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                        The office voided the last one: {voided.reason ?? "ask them why"}.{" "}
                        {draft
                            ? "Correct what was wrong before you submit."
                            : "Its answers are filled in below. Correct what was wrong, then take the photos and signatures again."}
                    </p>
                )}

                {restricted && !canSubmit && (
                    <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                        <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                            This is a Certificate of Compliance. Only a registered person your admin has given the
                            “Issue CoC” permission can submit it. You can look through the fields, but ask your office to
                            grant the permission (or send a registered colleague) to issue it.
                        </span>
                    </div>
                )}

                <div className="space-y-5">
                    {fields.map((field, index) => {
                        const id = fieldId(field, index);
                        const error = problem?.fieldId === id ? problem.message : limitProblem(field, values[id], today);
                        return (
                            <div key={id} id={`form-field-${id}`}>
                                <FieldRow
                                    field={field}
                                    value={values[id]}
                                    previews={previews}
                                    invalid={Boolean(error)}
                                    today={today}
                                    disabled={!canSubmit}
                                    onChange={(v) => setValue(id, v)}
                                    onToggleMulti={(opt) => toggleMulti(id, opt)}
                                    onAddPhoto={(file) => void addPhoto(id, field, file)}
                                    onRemovePhoto={(blobId) => removePhoto(id, blobId)}
                                />
                                {error && (
                                    <p role="alert" className="mt-1.5 text-sm font-medium text-rose-600">
                                        {error}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                    {fields.length === 0 && (
                        <p className="text-sm text-muted-foreground">This form has no fields configured.</p>
                    )}
                </div>
            </div>

            {/* Sticky submit */}
            <div className="border-t border-border bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
                <button
                    type="button"
                    disabled={!canSubmit || isSubmitting}
                    onClick={() => void handleSubmit()}
                    className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground transition active:scale-[0.99] disabled:opacity-50"
                >
                    {!canSubmit ? "Not authorised to submit" : isSubmitting ? "Submitting…" : "Submit form"}
                </button>
            </div>
        </div>
    );
}

function FieldLabel({ field }: { field: FormField }) {
    return (
        <div className="mb-1.5">
            <span className="block text-sm font-medium">
                {field.label}
                {field.unit && <span className="font-normal text-muted-foreground"> ({field.unit})</span>}
                {field.required && <span className="text-rose-500"> *</span>}
            </span>
            {field.help && field.type !== "passfail" && (
                <span className="mt-0.5 block text-xs text-muted-foreground">{field.help}</span>
            )}
        </div>
    );
}

function PassFailButtons({
    value,
    disabled,
    onChange,
    compact,
}: {
    value: unknown;
    disabled: boolean;
    onChange: (value: string) => void;
    compact?: boolean;
}) {
    return (
        <div className="grid grid-cols-3 gap-2" role="radiogroup">
            {PASS_FAIL_OPTIONS.map((opt) => {
                const on = value === opt.value;
                const tone =
                    opt.value === "pass"
                        ? "border-emerald-400 bg-emerald-50 text-emerald-800"
                        : opt.value === "fail"
                        ? "border-rose-400 bg-rose-50 text-rose-800"
                        : "border-slate-400 bg-slate-100 text-slate-700";
                return (
                    <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={disabled}
                        onClick={() => onChange(on ? "" : opt.value)}
                        className={`${compact ? "min-h-[44px]" : "min-h-[48px]"} rounded-xl border text-sm font-semibold transition active:scale-[0.98] disabled:opacity-60 ${
                            on ? tone : "border-input text-muted-foreground"
                        }`}
                    >
                        {opt.label}
                    </button>
                );
            })}
        </div>
    );
}

function TableField({
    field,
    value,
    disabled,
    onChange,
}: {
    field: FormField;
    value: unknown;
    disabled: boolean;
    onChange: (value: TableRow[]) => void;
}) {
    const columns = field.columns ?? [];
    const rows = Array.isArray(value) ? (value as TableRow[]) : [];
    const minRows = Math.max(field.minRows ?? 0, field.required ? 1 : 0);

    const setCell = (r: number, key: string, cell: string) =>
        onChange(rows.map((row, i) => (i === r ? { ...row, [key]: cell } : row)));

    return (
        <div>
            <FieldLabel field={field} />
            <div className="space-y-3">
                {rows.map((row, r) => (
                    <div key={r} className="rounded-xl border border-border p-3">
                        <div className="mb-2 flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                Row {r + 1}
                            </span>
                            <button
                                type="button"
                                disabled={disabled || rows.length <= Math.max(minRows, 1)}
                                onClick={() => onChange(rows.filter((_, i) => i !== r))}
                                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-rose-500 disabled:opacity-30"
                                aria-label={`Remove row ${r + 1}`}
                            >
                                <Trash2 className="h-4 w-4" />
                            </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                            {columns.map((col) => {
                                const cell = row[col.key] ?? "";
                                const label = (
                                    <span className="mb-1 block text-xs font-medium text-muted-foreground">
                                        {col.label}
                                        {col.unit ? ` (${col.unit})` : ""}
                                        {col.required && <span className="text-rose-500"> *</span>}
                                    </span>
                                );
                                if (col.type === "passfail") {
                                    return (
                                        <div key={col.key} className="col-span-2">
                                            {label}
                                            <PassFailButtons
                                                compact
                                                value={cell}
                                                disabled={disabled}
                                                onChange={(v) => setCell(r, col.key, v)}
                                            />
                                        </div>
                                    );
                                }
                                if (col.type === "select") {
                                    return (
                                        <label key={col.key} className="block">
                                            {label}
                                            <select
                                                className={INPUT}
                                                value={cell}
                                                disabled={disabled}
                                                onChange={(e) => setCell(r, col.key, e.target.value)}
                                            >
                                                <option value="">Select…</option>
                                                {(col.options ?? []).map((o) => (
                                                    <option key={o} value={o}>
                                                        {o}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                    );
                                }
                                return (
                                    <label key={col.key} className={col.type === "text" ? "col-span-2 block" : "block"}>
                                        {label}
                                        <input
                                            className={INPUT}
                                            type="text"
                                            inputMode={col.type === "number" ? "decimal" : "text"}
                                            value={cell}
                                            disabled={disabled}
                                            onChange={(e) => setCell(r, col.key, e.target.value)}
                                        />
                                    </label>
                                );
                            })}
                        </div>
                    </div>
                ))}
                <button
                    type="button"
                    disabled={disabled || rows.length >= 200}
                    onClick={() => onChange([...rows, emptyRow(columns)])}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 text-sm font-medium text-slate-700 active:scale-[0.99] disabled:opacity-50"
                >
                    <Plus className="h-4 w-4" /> Add row
                </button>
            </div>
        </div>
    );
}

function PhotoField({
    field,
    value,
    previews,
    disabled,
    onAdd,
    onRemove,
}: {
    field: FormField;
    value: unknown;
    previews: Record<string, string>;
    disabled: boolean;
    onAdd: (file: File) => void;
    onRemove: (blobId: string) => void;
}) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const photos = Array.isArray(value) ? (value as FormPhotoRef[]) : [];
    const max = field.maxCount ?? DEFAULT_MAX_PHOTOS;
    const min = Math.max(field.minCount ?? 0, field.required ? 1 : 0);

    return (
        <div>
            <FieldLabel field={field} />
            <p className="-mt-1 mb-2 text-xs text-muted-foreground">
                {photos.length} of {min > 0 ? `${min}${max > min ? `–${max}` : ""}` : `up to ${max}`} photo
                {max === 1 ? "" : "s"}
            </p>
            <div className="grid grid-cols-3 gap-2">
                {photos.map((p, i) => (
                    <div key={p.blobId} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-slate-100">
                        {previews[p.blobId] && (
                            <img src={previews[p.blobId]} alt={`${field.label} photo ${i + 1}`} className="h-full w-full object-cover" />
                        )}
                        {!disabled && (
                            <button
                                type="button"
                                onClick={() => onRemove(p.blobId)}
                                className="absolute right-1 top-1 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white"
                                aria-label={`Remove photo ${i + 1}`}
                            >
                                <X className="h-4 w-4" />
                            </button>
                        )}
                    </div>
                ))}
                {photos.length < max && (
                    <button
                        type="button"
                        disabled={disabled}
                        onClick={() => inputRef.current?.click()}
                        className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 text-xs font-medium text-slate-600 active:scale-[0.98] disabled:opacity-50"
                    >
                        <Camera className="h-6 w-6" />
                        Take photo
                    </button>
                )}
            </div>
            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) onAdd(file);
                }}
            />
        </div>
    );
}

function FieldRow({
    field,
    value,
    previews,
    invalid,
    today,
    disabled,
    onChange,
    onToggleMulti,
    onAddPhoto,
    onRemovePhoto,
}: {
    field: FormField;
    value: unknown;
    previews: Record<string, string>;
    invalid: boolean;
    today: string;
    disabled: boolean;
    onChange: (value: unknown) => void;
    onToggleMulti: (option: string) => void;
    onAddPhoto: (file: File) => void;
    onRemovePhoto: (blobId: string) => void;
}) {
    if (field.type === "section") {
        return (
            <div className="border-b border-border pb-1.5 pt-3">
                <h3 className="text-base font-semibold">{field.label}</h3>
                {field.help && (
                    <p className="mt-1.5 whitespace-pre-line rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{field.help}</p>
                )}
            </div>
        );
    }

    if (field.type === "table") {
        return <TableField field={field} value={value} disabled={disabled} onChange={onChange} />;
    }

    if (field.type === "photo") {
        return <PhotoField field={field} value={value} previews={previews} disabled={disabled} onAdd={onAddPhoto} onRemove={onRemovePhoto} />;
    }

    if (field.type === "passfail") {
        return (
            <div>
                <FieldLabel field={field} />
                <PassFailButtons value={value} disabled={disabled} onChange={onChange} />
            </div>
        );
    }

    if (field.type === "textarea") {
        return (
            <div>
                <FieldLabel field={field} />
                <textarea
                    className={`${INPUT} min-h-[96px] py-2.5`}
                    value={String(value ?? "")}
                    disabled={disabled}
                    onChange={(e) => onChange(e.target.value)}
                />
            </div>
        );
    }

    if (field.type === "boolean") {
        return (
            <div>
                <FieldLabel field={field} />
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={field.label}>
                    {[
                        { v: true, label: "Yes", tone: "border-emerald-400 bg-emerald-50 text-emerald-800" },
                        { v: false, label: "No", tone: "border-rose-400 bg-rose-50 text-rose-800" },
                    ].map((opt) => {
                        const on = value === opt.v;
                        return (
                            <button
                                key={opt.label}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                disabled={disabled}
                                onClick={() => onChange(on ? null : opt.v)}
                                className={`min-h-[48px] rounded-xl border text-sm font-semibold transition active:scale-[0.98] disabled:opacity-60 ${
                                    on ? opt.tone : "border-input text-muted-foreground"
                                }`}
                            >
                                {opt.label}
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }

    if (field.type === "checkbox") {
        const checked = value === true;
        return (
            <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(!checked)}
                className={`flex min-h-[52px] w-full items-center justify-between rounded-xl border px-4 text-left ${
                    checked ? "border-emerald-300 bg-emerald-50" : "border-input"
                } disabled:opacity-60`}
            >
                <span className="text-sm font-medium">
                    {field.label}
                    {field.required && <span className="text-rose-500"> *</span>}
                </span>
                <span
                    className={`inline-flex h-7 w-12 shrink-0 items-center rounded-full px-0.5 transition ${
                        checked ? "justify-end bg-emerald-500" : "justify-start bg-slate-300"
                    }`}
                >
                    <span className="h-6 w-6 rounded-full bg-white" />
                </span>
            </button>
        );
    }

    if (field.type === "select") {
        return (
            <div>
                <FieldLabel field={field} />
                <select
                    className={INPUT}
                    value={String(value ?? "")}
                    disabled={disabled}
                    onChange={(e) => onChange(e.target.value)}
                >
                    <option value="">Select…</option>
                    {(field.options ?? []).map((opt) => (
                        <option key={opt} value={opt}>
                            {opt}
                        </option>
                    ))}
                </select>
            </div>
        );
    }

    if (field.type === "multiselect") {
        const selected = Array.isArray(value) ? (value as string[]) : [];
        return (
            <div>
                <FieldLabel field={field} />
                <div className="space-y-2">
                    {(field.options ?? []).map((opt) => {
                        const on = selected.includes(opt);
                        return (
                            <button
                                key={opt}
                                type="button"
                                disabled={disabled}
                                onClick={() => onToggleMulti(opt)}
                                className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl border px-4 text-left text-sm ${
                                    on ? "border-emerald-300 bg-emerald-50" : "border-input"
                                } disabled:opacity-60`}
                            >
                                <span
                                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                                        on ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300"
                                    }`}
                                >
                                    {on && "✓"}
                                </span>
                                {opt}
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }

    if (field.type === "signature") {
        return (
            <div>
                <FieldLabel field={field} />
                <SignaturePad disabled={disabled} initialValue={String(value ?? "")} onChange={(v) => onChange(v ?? "")} />
            </div>
        );
    }

    // text / number / date — numbers use a text input with a decimal keypad so
    // "12,5" (decimal comma) is accepted as typed.
    return (
        <div>
            <FieldLabel field={field} />
            <input
                className={`${INPUT} ${invalid ? "border-rose-400" : ""}`}
                aria-label={field.label}
                aria-invalid={invalid}
                max={field.type === "date" && field.noFuture ? today : undefined}
                type={field.type === "date" ? "date" : "text"}
                inputMode={field.type === "number" ? "decimal" : undefined}
                value={String(value ?? "")}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}
