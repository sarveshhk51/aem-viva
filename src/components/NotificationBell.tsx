import { Link, useNavigate } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

interface NotificationRow {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

const KIND_LABEL: Record<string, string> = {
  test_published: "📚 New viva",
  attempt_submitted: "✅ Attempt submitted",
  attempt_auto_submitted: "🚨 Auto-submitted",
  student_joined: "👋 Student joined",
  proctor_violation: "⚠️ Proctor alert",
  resume_request: "⏸ Resume request",
};

/** Format an ISO date into a "5m ago" / "2h ago" string. */
function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.max(0, Math.floor(diff / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export function NotificationBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRow[]>([]);
  const popRef = useRef<HTMLDivElement>(null);
  const seenIds = useRef<Set<string>>(new Set());

  // Initial fetch
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("notifications")
        .select("id,user_id,kind,title,body,link,read_at,created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(30);
      if (cancelled) return;
      const rows = (data ?? []) as NotificationRow[];
      rows.forEach((r) => seenIds.current.add(r.id));
      setItems(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Realtime subscription with toast on new notification
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`notifications-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.new as NotificationRow;
          if (seenIds.current.has(row.id)) return;
          seenIds.current.add(row.id);
          setItems((prev) => [row, ...prev].slice(0, 30));
          // Toast popup
          const label = KIND_LABEL[row.kind] ?? "🔔 Notification";
          toast(label + " · " + row.title, {
            description: row.body ?? undefined,
            action: row.link
              ? {
                  label: "Open",
                  onClick: () => navigate({ to: row.link! }),
                }
              : undefined,
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.new as NotificationRow;
          setItems((prev) => prev.map((p) => (p.id === row.id ? row : p)));
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, navigate]);

  // Click-outside
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const unread = items.filter((n) => !n.read_at).length;

  const deleteNotification = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    e.preventDefault();
    setItems((prev) => prev.filter((n) => n.id !== id));
    await supabase.from("notifications").delete().eq("id", id);
  };

  const deleteAll = async () => {
    if (!user || items.length === 0) return;
    if (!confirm("Are you sure you want to delete all notifications?")) return;
    setItems([]);
    await supabase.from("notifications").delete().eq("user_id", user.id);
  };

  const markRead = async (id: string) => {
    const item = items.find((n) => n.id === id);
    if (item?.read_at) return;

    setItems((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)),
    );
    await supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", id);
  };

  return (
    <div className="relative" ref={popRef}>
      <button
        type="button"
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
        onClick={() => setOpen((v) => !v)}
        className="relative h-10 w-10 rounded-xl flex items-center justify-center hover:bg-secondary/70 transition-colors group"
      >
        <Bell className="h-[18px] w-[18px] text-muted-foreground group-hover:text-foreground transition-colors" />
        {unread > 0 && (
          <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-[10px] font-bold text-destructive-foreground flex items-center justify-center ring-2 ring-background">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute right-0 top-full mt-2 w-[360px] max-w-[92vw] glass-strong rounded-2xl shadow-elevated border border-border/60 overflow-hidden z-50"
          >
            <div className="px-4 py-3 border-b border-border/40 flex items-center justify-between">
              <div className="text-sm font-semibold">Notifications</div>
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={deleteAll}
                  className="text-xs text-muted-foreground hover:text-destructive inline-flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete all
                </button>
              )}
            </div>
            <div className="max-h-[60vh] overflow-y-auto">
              {items.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-muted-foreground">
                  You're all caught up.
                </div>
              ) : (
                items.map((n) => {
                  const inner = (
                    <div
                      className={`relative group/item px-4 py-3 border-b border-border/40 last:border-0 hover:bg-secondary/40 transition-colors cursor-pointer ${
                        n.read_at ? "opacity-70" : ""
                      }`}
                      onClick={() => {
                        void markRead(n.id);
                        if (n.link) {
                          setOpen(false);
                        }
                      }}
                    >
                      <div className="flex items-start gap-2.5 pr-6">
                        {!n.read_at && (
                          <span className="mt-1.5 h-2 w-2 rounded-full bg-primary shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {KIND_LABEL[n.kind] ?? n.kind}
                          </div>
                          <div className="text-sm font-medium truncate">{n.title}</div>
                          {n.body && (
                            <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                              {n.body}
                            </div>
                          )}
                          <div className="text-[10px] text-muted-foreground/70 mt-1">
                            {timeAgo(n.created_at)} ago
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => void deleteNotification(e, n.id)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg opacity-0 group-hover/item:opacity-100 hover:bg-destructive/10 hover:text-destructive transition-all"
                        title="Delete notification"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                  return n.link ? (
                    <Link key={n.id} to={n.link} preload="intent" className="block">
                      {inner}
                    </Link>
                  ) : (
                    <div key={n.id}>{inner}</div>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
