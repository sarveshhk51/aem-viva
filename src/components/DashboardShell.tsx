import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { Logo } from "./Logo";

export interface NavItem {
  label: string;
  to: string;
  icon: ReactNode;
}

interface DashboardShellProps {
  role: "student" | "faculty";
  items: NavItem[];
  user?: { name: string; email: string };
}

export function DashboardShell({
  role,
  items,
  user = { name: "Ada Lovelace", email: "ada@vit.edu" },
}: DashboardShellProps) {
  const location = useLocation();

  return (
    <div className="min-h-screen bg-surface flex">
      <aside className="hidden lg:flex w-64 flex-col border-r border-border bg-background sticky top-0 h-screen">
        <div className="px-6 py-5 border-b border-border">
          <Logo />
        </div>
        <nav className="flex-1 p-3 space-y-0.5">
          {items.map((item) => {
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-secondary"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId={`nav-${role}`}
                    className="absolute inset-0 bg-secondary rounded-xl"
                    transition={{ type: "spring", bounce: 0.15, duration: 0.5 }}
                  />
                )}
                <span className="relative flex items-center gap-3">
                  <span
                    className={`h-5 w-5 flex items-center justify-center ${active ? "text-primary" : ""}`}
                  >
                    {item.icon}
                  </span>
                  {item.label}
                </span>
              </Link>
            );
          })}
        </nav>
        <div className="p-3 border-t border-border">
          <div className="flex items-center gap-3 px-3 py-2 rounded-xl">
            <div className="h-9 w-9 rounded-full bg-[var(--gradient-primary)] flex items-center justify-center text-primary-foreground text-sm font-semibold">
              {user.name.charAt(0)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium truncate">{user.name}</div>
              <div className="text-xs text-muted-foreground truncate">
                {user.email}
              </div>
            </div>
          </div>
          <Link
            to="/"
            className="mt-1 block text-xs text-muted-foreground hover:text-foreground px-3 py-2"
          >
            ← Sign out
          </Link>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        <div className="lg:hidden glass-strong border-b border-border px-5 py-3 flex items-center justify-between sticky top-0 z-30">
          <Logo />
          <Link to="/" className="text-xs text-muted-foreground">
            Sign out
          </Link>
        </div>
        <div className="max-w-6xl mx-auto p-6 md:p-10">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
