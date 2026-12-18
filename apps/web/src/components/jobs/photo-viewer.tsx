"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { ExternalLink, Loader2, PenLine, Undo2 } from "lucide-react";
import api from "../../lib/api";
import { ONLINE_ONLY_MUTATION } from "../../lib/offline-mutations";
import { cn } from "../../lib/utils";
import { useToast } from "../../hooks/use-toast";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../ui/dialog";

export type PhotoTag = "BEFORE" | "AFTER";

export interface ViewablePhoto {
  id: string;
  url: string;
  thumbnailUrl?: string | null;
  caption?: string | null;
  tag?: PhotoTag | null;
  markedUpFromId?: string | null;
}

const TAG_LABEL: Record<PhotoTag, string> = {
  BEFORE: "Before",
  AFTER: "After",
};

export function PhotoTagBadge({
  photo,
  className,
}: {
  photo: ViewablePhoto;
  className?: string;
}) {
  if (!photo.tag && !photo.markedUpFromId) return null;
  return (
    <span
      className={cn(
        "pointer-events-none absolute left-1 top-1 flex gap-1",
        className,
      )}
    >
      {photo.tag && (
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white",
            photo.tag === "BEFORE" ? "bg-slate-700/85" : "bg-emerald-700/85",
          )}
        >
          {TAG_LABEL[photo.tag]}
        </span>
      )}
      {photo.markedUpFromId && (
        <span
          className="inline-flex items-center rounded bg-rose-600/90 px-1 py-0.5 text-white"
          aria-label="Marked up"
        >
          <PenLine className="h-2.5 w-2.5" />
        </span>
      )}
    </span>
  );
}

/** None / Before / After segmented control. */
export function PhotoTagPicker({
  value,
  onChange,
  disabled,
  className,
}: {
  value: PhotoTag | null;
  onChange: (tag: PhotoTag | null) => void;
  disabled?: boolean;
  className?: string;
}) {
  const options: Array<{ v: PhotoTag | null; label: string }> = [
    { v: null, label: "No tag" },
    { v: "BEFORE", label: "Before" },
    { v: "AFTER", label: "After" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Photo tag"
      className={cn("inline-flex rounded-lg bg-slate-100 p-0.5", className)}
    >
      {options.map((o) => (
        <button
          key={o.label}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          disabled={disabled}
          onClick={() => onChange(o.v)}
          className={cn(
            "min-h-9 flex-1 whitespace-nowrap rounded-md px-3 text-xs font-medium transition disabled:opacity-50",
            value === o.v
              ? "bg-white text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type Color = "red" | "yellow" | "white";
type Stroke = { color: Color; width: number; points: Array<[number, number]> };
const SWATCH: Record<Color, string> = {
  red: "#ef4444",
  yellow: "#facc15",
  white: "#ffffff",
};
const STROKE_WIDTH = 0.008;
// Drop points closer than this (relative units) so long strokes stay small enough to send.
const MIN_STEP = 0.004;

function MarkupEditor({
  photo,
  onSaved,
  onCancel,
}: {
  photo: ViewablePhoto;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { toast } = useToast();
  const img = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Stroke | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [color, setColor] = useState<Color>("red");

  const redraw = useCallback((list: Stroke[]) => {
    const c = canvas.current;
    const el = img.current;
    if (!c || !el) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = el.clientWidth * ratio;
    c.height = el.clientHeight * ratio;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const long = Math.max(el.clientWidth, el.clientHeight);
    for (const s of list) {
      ctx.strokeStyle = SWATCH[s.color];
      ctx.fillStyle = SWATCH[s.color];
      ctx.lineWidth = s.width * long;
      ctx.beginPath();
      if (s.points.length === 1) {
        const [x, y] = s.points[0];
        ctx.arc(x * el.clientWidth, y * el.clientHeight, (s.width * long) / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      s.points.forEach(([x, y], i) => {
        const px = x * el.clientWidth;
        const py = y * el.clientHeight;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    const onResize = () => redraw(strokes);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [redraw, strokes]);

  const at = (e: ReactPointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return [
      clamp((e.clientX - r.left) / r.width),
      clamp((e.clientY - r.top) / r.height),
    ];
  };

  const save = useMutation({
    ...ONLINE_ONLY_MUTATION,
    mutationFn: () =>
      api.post(
        `/media/photos/${photo.id}/markup`,
        { strokes },
        { timeout: 60_000 },
      ),
    onSuccess: () => {
      toast({
        title: "Marked-up copy saved",
        description: "The original photo is kept as it was.",
      });
      onSaved();
    },
    onError: (e: any) =>
      toast({
        title: "Could not save the drawing",
        description:
          e?.response?.data?.message ??
          (navigator.onLine ? "" : "You're offline. Try again with signal."),
        variant: "destructive",
      }),
  });

  return (
    <div className="space-y-3">
      <div className="flex justify-center rounded-lg bg-slate-950">
        <div className="relative inline-block">
          <img
            ref={img}
            src={photo.url}
            alt={photo.caption || "Job photo"}
            onLoad={() => redraw(strokes)}
            draggable={false}
            className="block max-h-[60vh] max-w-full select-none"
          />
          <canvas
            ref={canvas}
            aria-label="Draw on the photo"
            className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drawing.current = { color, width: STROKE_WIDTH, points: [at(e)] };
              redraw([...strokes, drawing.current]);
            }}
            onPointerMove={(e) => {
              const s = drawing.current;
              if (!s) return;
              const p = at(e);
              const [lx, ly] = s.points[s.points.length - 1];
              if (
                Math.hypot(p[0] - lx, p[1] - ly) < MIN_STEP ||
                s.points.length >= 2000
              )
                return;
              s.points.push(p);
              redraw([...strokes, s]);
            }}
            onPointerUp={() => {
              const s = drawing.current;
              drawing.current = null;
              if (s) setStrokes((prev) => [...prev, s].slice(-200));
            }}
            onPointerCancel={() => {
              drawing.current = null;
              redraw(strokes);
            }}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex items-center gap-2"
          role="radiogroup"
          aria-label="Pen colour"
        >
          {(Object.keys(SWATCH) as Color[]).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={c}
              onClick={() => setColor(c)}
              className={cn(
                "h-9 w-9 rounded-full border-2 transition",
                color === c
                  ? "border-slate-900 ring-2 ring-slate-900/20"
                  : "border-slate-300",
              )}
              style={{ backgroundColor: SWATCH[c] }}
            />
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-1 h-9 gap-1.5"
            disabled={strokes.length === 0}
            onClick={() => {
              const next = strokes.slice(0, -1);
              setStrokes(next);
              redraw(next);
            }}
          >
            <Undo2 className="h-4 w-4" /> Undo
          </Button>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={strokes.length === 0 || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending && (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            )}
            Save copy
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Full-size photo with Before/After tagging and a "mark up" drawing mode. */
export function PhotoViewer({
  photo,
  onOpenChange,
  onChanged,
}: {
  photo: ViewablePhoto | null;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [marking, setMarking] = useState(false);
  const [tag, setTag] = useState<PhotoTag | null>(photo?.tag ?? null);
  useEffect(() => {
    setTag(photo?.tag ?? null);
    setMarking(false);
  }, [photo?.id, photo?.tag]);

  const saveTag = useMutation({
    ...ONLINE_ONLY_MUTATION,
    mutationFn: (next: PhotoTag | null) =>
      api.patch(`/media/photos/${photo!.id}`, { tag: next }),
    onMutate: (next) => {
      const prev = tag;
      setTag(next);
      return prev;
    },
    onSuccess: onChanged,
    onError: (e: any, _next, prev) => {
      setTag(prev ?? null);
      toast({
        title: "Could not change the tag",
        description: e?.response?.data?.message ?? "",
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={!!photo} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[100dvh] max-w-3xl gap-3 overflow-y-auto p-4 sm:p-6">
        <DialogTitle className="pr-8 text-base">
          {photo?.caption || "Job photo"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          View, tag or mark up this photo
        </DialogDescription>
        {photo &&
          (marking ? (
            <MarkupEditor
              photo={photo}
              onCancel={() => setMarking(false)}
              onSaved={() => {
                setMarking(false);
                onChanged();
                onOpenChange(false);
              }}
            />
          ) : (
            <>
              <div className="flex justify-center rounded-lg bg-slate-950">
                <img
                  src={photo.url}
                  alt={photo.caption || "Job photo"}
                  className="block max-h-[60vh] max-w-full"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <PhotoTagPicker
                  value={tag}
                  onChange={(t) => saveTag.mutate(t)}
                  disabled={saveTag.isPending}
                  className="flex w-full sm:inline-flex sm:w-auto"
                />
                <div className="flex gap-2">
                  <Button variant="outline" asChild className="gap-1.5">
                    <a href={photo.url} target="_blank" rel="noreferrer">
                      <ExternalLink className="h-4 w-4" /> Full size
                    </a>
                  </Button>
                  <Button onClick={() => setMarking(true)} className="gap-1.5">
                    <PenLine className="h-4 w-4" /> Mark up
                  </Button>
                </div>
              </div>
            </>
          ))}
      </DialogContent>
    </Dialog>
  );
}
