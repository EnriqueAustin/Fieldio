"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Eye,
  EyeOff,
  FileImage,
  FileText,
  Loader2,
  Paperclip,
  Trash2,
  Upload,
} from "lucide-react";
import api from "../../lib/api";
import { ONLINE_ONLY_MUTATION } from "../../lib/offline-mutations";
import { cn } from "../../lib/utils";
import { useToast } from "../../hooks/use-toast";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";

export interface JobDocument {
  id: string;
  name: string;
  url: string;
  contentType: string | null;
  sizeBytes: number | null;
  visibleToTech: boolean;
  createdAt: string;
}

const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

function sizeLabel(bytes: number | null) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function DocIcon({
  type,
  className,
}: {
  type: string | null;
  className?: string;
}) {
  const Icon = type?.startsWith("image/") ? FileImage : FileText;
  return <Icon className={className} aria-hidden />;
}

export function useJobDocuments(jobId: string | undefined) {
  return useQuery<JobDocument[]>({
    queryKey: ["job-documents", jobId],
    queryFn: () =>
      api.get(`/documents/jobs/${jobId}`).then((r) => r.data.data.documents),
    enabled: !!jobId,
    staleTime: 60_000,
  });
}

const errMessage = (e: any, fallback: string) =>
  e?.response?.data?.message ?? fallback;

/** Office view: attach plans, permits and specs to a job and choose what the tech sees. */
export function JobDocumentsPanel({
  jobId,
  canDelete,
}: {
  jobId: string;
  canDelete: boolean;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [forTech, setForTech] = useState(true);
  const { data: docs = [], isLoading } = useJobDocuments(jobId);
  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["job-documents", jobId] });

  const upload = useMutation({
    ...ONLINE_ONLY_MUTATION,
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("visibleToTech", String(forTech));
      return api.post(`/documents/jobs/${jobId}`, form, { timeout: 120_000 });
    },
    onSuccess: refresh,
    onError: (e) =>
      toast({
        title: "Could not attach the file",
        description: errMessage(e, ""),
        variant: "destructive",
      }),
  });
  const toggle = useMutation({
    ...ONLINE_ONLY_MUTATION,
    mutationFn: (d: JobDocument) =>
      api.patch(`/documents/${d.id}`, { visibleToTech: !d.visibleToTech }),
    onSuccess: refresh,
    onError: (e) =>
      toast({
        title: "Could not change who sees it",
        description: errMessage(e, ""),
        variant: "destructive",
      }),
  });
  const remove = useMutation({
    ...ONLINE_ONLY_MUTATION,
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: refresh,
    onError: (e) =>
      toast({
        title: "Could not delete the file",
        description: errMessage(e, ""),
        variant: "destructive",
      }),
  });

  return (
    <div className="surface-card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border/60 px-6 py-4">
        <div>
          <h3 className="font-semibold">Files</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Plans, permits and specs for this job. PDF or photo, up to 20 MB.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={forTech}
              onChange={(e) => setForTech(e.target.checked)}
              className="h-4 w-4 rounded border-border"
            />
            Tech can see it
          </label>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload.mutate(file);
              e.target.value = "";
            }}
          />
          <Button
            size="sm"
            onClick={() => input.current?.click()}
            disabled={upload.isPending}
            className="gap-1.5"
          >
            {upload.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            Attach file
          </Button>
        </div>
      </div>
      {isLoading ? (
        <div className="h-24 animate-pulse bg-slate-50" />
      ) : docs.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <Paperclip className="mb-2 h-5 w-5 text-slate-400" aria-hidden />
          <p className="text-sm font-medium">No files yet</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Attach a plan or permit so the tech has it on site.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border/60">
          {docs.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-6 py-3">
              <DocIcon
                type={d.contentType}
                className="h-5 w-5 shrink-0 text-slate-500"
              />
              <div className="min-w-0 flex-1">
                <a
                  href={d.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate text-sm font-medium hover:underline"
                >
                  {d.name}
                </a>
                <p className="text-xs text-muted-foreground">
                  {[
                    sizeLabel(d.sizeBytes),
                    format(new Date(d.createdAt), "d MMM yyyy"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => toggle.mutate(d)}
                disabled={toggle.isPending && toggle.variables?.id === d.id}
                aria-pressed={d.visibleToTech}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition disabled:opacity-50",
                  d.visibleToTech
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    : "border-border text-muted-foreground hover:bg-slate-50",
                )}
              >
                {d.visibleToTech ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {d.visibleToTech ? "Tech sees it" : "Office only"}
                </span>
              </button>
              {canDelete && (
                <button
                  type="button"
                  aria-label={`Delete ${d.name}`}
                  onClick={() => {
                    if (confirm(`Delete "${d.name}"?`)) remove.mutate(d.id);
                  }}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Field console: the files the office shared for this job. Renders nothing when there are none. */
export function TechJobDocumentsCard({ jobId }: { jobId: string }) {
  const { data: docs = [] } = useJobDocuments(jobId);
  if (docs.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Paperclip className="h-4 w-4" />
          Job files
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {docs.map((d) => (
          <a
            key={d.id}
            href={d.url}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-12 items-center gap-3 rounded-xl border px-4 py-3 transition active:bg-slate-50"
          >
            <DocIcon
              type={d.contentType}
              className="h-5 w-5 shrink-0 text-slate-500"
            />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              {d.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {sizeLabel(d.sizeBytes)}
            </span>
          </a>
        ))}
      </CardContent>
    </Card>
  );
}
