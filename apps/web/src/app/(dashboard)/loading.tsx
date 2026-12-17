// Next prefetches this boundary, so detail pages (/jobs/[id] etc.) show it on click
// instead of freezing on the old page while the server responds.
export default function DashboardLoading() {
  return (
    <div aria-busy="true" aria-label="Loading page" className="space-y-4">
      <div className="h-8 w-56 animate-pulse rounded-lg bg-slate-200/70" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="surface-card h-24 animate-pulse" />
        ))}
      </div>
      <div className="surface-card h-72 animate-pulse" />
    </div>
  );
}
