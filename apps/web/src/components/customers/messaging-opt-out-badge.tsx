import { MessageSquareOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "../../lib/utils";

/**
 * A STOP reply mutes SMS and WhatsApp only; stopping updates on the customer portal mutes email too.
 */
export function MessagingOptOutBadge({
    optedOutAt,
    emailOptedOutAt,
}: {
    optedOutAt?: string | null;
    emailOptedOutAt?: string | null;
}) {
    const since = optedOutAt ?? emailOptedOutAt;
    if (!since) return null;
    const label = !emailOptedOutAt
        ? "Opted out of SMS/WhatsApp"
        : optedOutAt
          ? "Opted out of all updates"
          : "Opted out of email";
    return (
        <Badge
            variant="outline"
            className="gap-1 border-amber-300 bg-amber-50 text-amber-800"
            title={`Since ${formatDate(since)}.${emailOptedOutAt ? "" : " They still get email."}`}
        >
            <MessageSquareOff className="h-3 w-3" aria-hidden="true" />
            {label}
        </Badge>
    );
}
