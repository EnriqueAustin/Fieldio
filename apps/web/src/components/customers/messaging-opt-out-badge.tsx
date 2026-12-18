import { MessageSquareOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** Shown when the customer replied STOP: no SMS or WhatsApp reaches them until they reply START. */
export function MessagingOptOutBadge({ optedOutAt }: { optedOutAt?: string | null }) {
    if (!optedOutAt) return null;
    const since = new Date(optedOutAt).toLocaleDateString("en-ZA", {
        day: "numeric",
        month: "short",
        year: "numeric",
    });
    return (
        <Badge
            variant="outline"
            className="gap-1 border-amber-300 bg-amber-50 text-amber-800"
            title={`Replied STOP on ${since}. They still get email.`}
        >
            <MessageSquareOff className="h-3 w-3" aria-hidden="true" />
            Opted out of SMS/WhatsApp
        </Badge>
    );
}
