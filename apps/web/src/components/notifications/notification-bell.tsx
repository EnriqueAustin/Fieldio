"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import { Bell } from "lucide-react";
import api from "../../lib/api";
import { OPEN_JOB_EVENT } from "../../lib/open-job-event";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { ScrollArea } from "../ui/scroll-area";
import { socket } from "../../lib/socket";
import { useToast } from "../ui/use-toast";
import { useAuthStore } from "../../store/auth";
import { HOME_PATH, appPath } from "../../lib/home-path";

interface StoredNotification {
  id: string;
  title: string;
  message: string;
  url?: string | null;
  readAt: string | null;
  createdAt: string;
}

interface Feed {
  notifications: StoredNotification[];
  unreadCount: number;
}

const FEED_KEY = ["notifications"] as const;

// Notifications are stored per user; the socket event only says "something new
// arrived", so the stored feed is the source of truth after a reload.
export function NotificationBell() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const accessToken = useAuthStore((s) => s.accessToken);
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const { data, isError } = useQuery<Feed>({
    queryKey: FEED_KEY,
    queryFn: () => api.get("/notifications").then((r) => r.data.data),
    enabled: !!accessToken,
    refetchInterval: 120_000,
  });

  const markRead = useMutation({
    mutationFn: (body: { ids: string[] } | { all: true }) =>
      api.post("/notifications/read", body),
    onSettled: () => queryClient.invalidateQueries({ queryKey: FEED_KEY }),
  });

  useEffect(() => {
    if (!accessToken) return;
    if (!socket.connected) {
      socket.connect();
    }

    const onNotification = (incoming: { title: string; message: string }) => {
      void queryClient.invalidateQueries({ queryKey: FEED_KEY });
      toast({ title: incoming.title, description: incoming.message });
    };
    socket.on("notification:received", onNotification);

    return () => {
      socket.off("notification:received", onNotification);
    };
  }, [toast, accessToken, queryClient]);

  const openNotification = (n: StoredNotification) => {
    if (n.readAt === null) markRead.mutate({ ids: [n.id] });
    if (!n.url) return;
    const url = appPath(n.url);
    if (url === HOME_PATH) return;
    setOpen(false);
    const jobId = url.startsWith(`${HOME_PATH}?job=`) ? url.slice(HOME_PATH.length + 5) : null;
    if (jobId && window.location.pathname === HOME_PATH) {
      window.dispatchEvent(new CustomEvent(OPEN_JOB_EVENT, { detail: decodeURIComponent(jobId) }));
      return;
    }
    router.push(url);
  };

  const notifications = data?.notifications ?? [];
  const unread = data?.unreadCount ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <Bell className="h-5 w-5" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
          <span className="sr-only">
            {unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80" align="end">
        <div className="mb-3 flex items-center justify-between">
          <h4 className="font-medium leading-none">Notifications</h4>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => markRead.mutate({ all: true })}
              disabled={markRead.isPending}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
            >
              Mark all read
            </button>
          )}
        </div>
        <ScrollArea className="h-60">
          {isError ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              Could not load notifications.
            </p>
          ) : notifications.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No notifications yet.
            </p>
          ) : (
            <ul className="space-y-1">
              {notifications.map((n) => {
                const isUnread = n.readAt === null;
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openNotification(n)}
                      className={cn(
                        "w-full rounded border-b p-2 text-left text-sm last:border-0 hover:bg-muted",
                        !isUnread && "opacity-60",
                      )}
                    >
                      <div className="flex items-start gap-2">
                        {isUnread && (
                          <span
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-600"
                            aria-label="Unread"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold">{n.title}</div>
                          <div className="text-xs text-muted-foreground">
                            {n.message}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {formatDistanceToNowStrict(new Date(n.createdAt))}{" "}
                            ago
                          </div>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
