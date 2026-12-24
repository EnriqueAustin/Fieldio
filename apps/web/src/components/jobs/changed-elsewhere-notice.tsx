import { AlertTriangle } from "lucide-react";
import { Button } from "../ui/button";

export function ChangedElsewhereNotice({
    message,
    loading,
    onLoadLatest,
}: {
    message: string;
    loading: boolean;
    onLoadLatest: () => void;
}) {
    return (
        <div role="alert" className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div className="min-w-0 space-y-2">
                <p className="text-sm">{message}</p>
                <Button type="button" variant="outline" size="sm" onClick={onLoadLatest} disabled={loading}>
                    {loading ? "Loading…" : "Load the latest"}
                </Button>
                <p className="text-xs text-amber-800">What you typed is kept.</p>
            </div>
        </div>
    );
}
