"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Camera, ImagePlus, UploadCloud } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { Input } from "../../ui/input";
import type { useJobPhotos } from "./use-photos";
import type { JobPhoto, TechnicianJob } from "./types";
import { PhotoTagBadge, PhotoTagPicker, PhotoViewer } from "../../jobs/photo-viewer";

interface PhotosCardProps {
    job: TechnicianJob;
    photos: ReturnType<typeof useJobPhotos>;
}

/** Camera-first photo capture. Two big buttons — take a photo (rear camera) or
 *  pull from the gallery (multi-select). Files auto-queue to the offline upload
 *  queue the instant they're picked; the caption is optional and never blocks. */
export function PhotosCard({ job, photos }: PhotosCardProps) {
    const cameraRef = useRef<HTMLInputElement | null>(null);
    const galleryRef = useRef<HTMLInputElement | null>(null);
    const { photoCaption, setPhotoCaption, photoTag, setPhotoTag, queuePhotoUpload, queuedUploads } = photos;
    const queryClient = useQueryClient();
    const [viewing, setViewing] = useState<JobPhoto | null>(null);

    // Photos captured but not yet uploaded (newest first) — shown in the grid
    // with a badge so the tech can see the shot took even with no signal.
    const queuedForJob = queuedUploads
        .filter((upload) => upload.jobId === job.id)
        .sort((a, b) => b.createdAt - a.createdAt);

    const queueFiles = (fileList: FileList | null) => {
        if (!fileList || fileList.length === 0) return;
        const caption = photoCaption;
        Array.from(fileList).forEach((file) => {
            // Fire-and-forget: bytes persist to IndexedDB and the upload is queued
            // so it survives reconnect/reload even with no signal.
            void queuePhotoUpload(job.id, file, caption, photoTag);
        });
        setPhotoCaption("");
        if (cameraRef.current) cameraRef.current.value = "";
        if (galleryRef.current) galleryRef.current.value = "";
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle>Job photos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-3">
                    <div className="space-y-1.5">
                        <label htmlFor="photo-caption" className="text-xs font-medium text-muted-foreground">
                            Caption for next photos (optional)
                        </label>
                        <Input
                            id="photo-caption"
                            className="h-11"
                            value={photoCaption}
                            onChange={(event) => setPhotoCaption(event.target.value)}
                            placeholder="Damage, meter reading, completed work…"
                        />
                    </div>

                    <div className="space-y-1.5">
                        <span className="text-xs font-medium text-muted-foreground">Tag next photos</span>
                        <PhotoTagPicker value={photoTag} onChange={setPhotoTag} className="flex w-full" />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <button
                            type="button"
                            onClick={() => cameraRef.current?.click()}
                            className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl bg-slate-900 text-white active:scale-[0.98] transition"
                        >
                            <Camera className="h-6 w-6" />
                            <span className="text-sm font-semibold">Take photo</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => galleryRef.current?.click()}
                            className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-slate-300 bg-background active:scale-[0.98] transition"
                        >
                            <ImagePlus className="h-6 w-6" />
                            <span className="text-sm font-semibold">Add from gallery</span>
                        </button>
                    </div>

                    <input
                        ref={cameraRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(event) => queueFiles(event.target.files)}
                    />
                    <input
                        ref={galleryRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(event) => queueFiles(event.target.files)}
                    />
                </div>

                {job.photos.length === 0 && queuedForJob.length === 0 ? (
                    <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                        No photos yet. Tap “Take photo” to capture the job.
                    </div>
                ) : (
                    <div className="grid grid-cols-3 gap-2">
                        {queuedForJob.map((upload) => (
                            <div
                                key={upload.id}
                                className="relative aspect-square overflow-hidden rounded-lg border bg-slate-100"
                                title={upload.rejected ?? (upload.caption || "Waiting to upload")}
                            >
                                <img
                                    src={upload.objectUrl}
                                    alt={upload.caption || "Photo waiting to upload"}
                                    className={`h-full w-full object-cover ${upload.rejected ? "opacity-40 grayscale" : "opacity-80"}`}
                                />
                                {upload.rejected ? (
                                    <>
                                        <span className="absolute left-1 top-1 rounded-full bg-rose-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                                            Not uploaded
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (window.confirm(`${upload.rejected}\n\nDiscard this photo from the phone?`)) {
                                                    void photos.discardQueued(upload.id);
                                                }
                                            }}
                                            className="absolute inset-x-1 bottom-1 min-h-[32px] rounded-md bg-white/95 text-[11px] font-semibold text-rose-700 shadow"
                                        >
                                            Discard
                                        </button>
                                    </>
                                ) : (
                                    <span className="absolute left-1 top-1 inline-flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] font-medium text-white">
                                        <UploadCloud className="h-3 w-3" />
                                        Waiting
                                    </span>
                                )}
                                {upload.caption && !upload.rejected && (
                                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-[10px] text-white">
                                        {upload.caption}
                                    </span>
                                )}
                            </div>
                        ))}
                        {job.photos.map((photo) => (
                            <button
                                key={photo.id}
                                type="button"
                                onClick={() => setViewing(photo)}
                                className="group relative aspect-square overflow-hidden rounded-lg border bg-slate-100"
                                title={photo.caption || format(new Date(photo.createdAt), "d MMM yyyy, HH:mm")}
                            >
                                <PhotoTagBadge photo={photo} />
                                <img
                                    src={photo.thumbnailUrl || photo.url}
                                    alt={photo.caption || "Job photo"}
                                    className="h-full w-full object-cover"
                                />
                                {photo.caption && (
                                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-[10px] text-white">
                                        {photo.caption}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                )}
            </CardContent>
            <PhotoViewer
                photo={viewing}
                onOpenChange={(open) => !open && setViewing(null)}
                onChanged={() => void queryClient.invalidateQueries({ queryKey: ["technician-assigned-jobs"] })}
            />
        </Card>
    );
}
