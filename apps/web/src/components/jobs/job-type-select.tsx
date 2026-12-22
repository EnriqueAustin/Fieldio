"use client";

import { useQuery } from "@tanstack/react-query";
import api from "../../lib/api";
import { cn } from "../../lib/utils";

export type JobTypeOption = { id: string; name: string };

export function useJobTypes() {
  return useQuery({
    queryKey: ["job-templates"],
    queryFn: () =>
      api
        .get("/job-templates")
        .then((r) => r.data.data.templates as JobTypeOption[]),
    staleTime: 60_000,
  });
}

/**
 * Picks a job type (job template). The type decides which forms, such as a CoC,
 * and which checklist items are required before the job can be completed.
 * `current` keeps a retired type visible when it is already set.
 */
export function JobTypeSelect({
  id,
  value,
  onChange,
  current,
  className,
  emptyLabel = "No job type",
}: {
  id?: string;
  value: string;
  onChange: (templateId: string) => void;
  current?: JobTypeOption | null;
  className?: string;
  emptyLabel?: string;
}) {
  const { data: types = [], isLoading, isError } = useJobTypes();
  const options =
    current && !types.some((t) => t.id === current.id)
      ? [...types, current]
      : types;

  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={isLoading}
      className={cn(
        "h-10 w-full rounded-md border border-input bg-background px-3 text-sm",
        className,
      )}
    >
      <option value="">
        {isLoading
          ? "Loading job types…"
          : isError
            ? "Couldn't load job types"
            : emptyLabel}
      </option>
      {options.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );
}
