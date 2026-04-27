import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { Aurora } from "./Aurora";
import { useAuth, displayName } from "@/lib/auth";

export interface NavItem {
  label: string;
  to: string;
  icon: ReactNode;
}

interface DashboardShellProps {
  role: "student" | "faculty";
  items: NavItem[];
}

export function DashboardShell({ role, items }: DashboardShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, user, loading, hasRole, signOut } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Route guard
  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate({ to: role === "faculty" ? "/login/faculty" : "/login/student" });
      return;
    }
    if (!hasRole(role)) {
      navigate({ to: hasRole("faculty") ? "/faculty" : "/student" });
    }
  }, [loading, user, hasRole, role, navigate]);

  // Close mobile nav on route change
  useEffect(() => {
    setMobileNavOpen(false);
    setProfileOpen(false);
  }, [location.pathname]);

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <div className="h-6 w-6 rounded-full border-2 border-foreground/20 border-t-foreground animate-spin" />
      </div>
    );
  }

  const name = displayName(profile, user.email);
  const email = profile?.email ?? user.email ?? "";
  const initial = name.charAt(0).toUpperCase();

  const handleSignOut = async () => {
    await signOut();
    navigate({ to: "/" });
  };

  return (
    <div className="min-h-screen flex relative">
      {role === "student" && <Aurora />}

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-64 flex-col sticky top-0 h-screen p-3">
        <div className="glass-strong rounded-3xl flex-1 flex flex-col shadow-soft border border-border/60">
          <div className="px-5 py-5 border-b border-border/40">
            <Logo />
          </div>

          <nav className="flex-1 p-2.5 space-y-1">
            {items.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  preload="intent"
                  className={`relative flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm font-medium transition-all duration-200 group ${
                    active
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {active && (
                    <>
                      <motion.span
                        layoutId={`nav-bg-${role}`}
                        className="absolute inset-0 rounded-2xl"
                        style={{
                          background:
                            "linear-gradient(135deg, oklch(0.95 0.04 260 / 0.9), oklch(0.97 0.02 280 / 0.7))",
                        }}
                        transition={{ type: "spring", bounce: 0.18, duration: 0.5 }}
                      />
                      <motion.span
                        layoutId={`nav-accent-${role}`}
                        className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-[var(--gradient-primary)]"
                        transition={{ type: "spring", bounce: 0.2, duration: 0.5 }}
                      />
                    </>
                  )}
                  <span className="relative flex items-center gap-3 transition-transform duration-200 group-hover:translate-x-0.5">
                    <span
                      className={`h-5 w-5 flex items-center justify-center transition-colors ${
                        active ? "text-primary" : ""
                      }`}
                    >
                      {item.icon}
                    </span>
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </nav>

          {/* Profile section */}
          <div className="p-2.5 border-t border-border/40 relative">
            <button
              type="button"
              onClick={() => setProfileOpen((v) => !v)}
              className="w-full flex items-center gap-3 p-2 rounded-2xl hover:bg-secondary/70 transition-all duration-200 group"
            >
              <div className="relative h-9 w-9 rounded-full bg-[var(--gradient-primary)] flex items-center justify-center text-primary-foreground text-sm font-semibold shrink-0 shadow-soft group-hover:shadow-glow transition-shadow">
                {initial}
              </div>
              <div className="min-w-0 flex-1 text-left">
                <div className="text-sm font-semibold truncate">{name}</div>
                <div className="text-xs text-muted-foreground truncate">{email}</div>
              </div>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                className={`text-muted-foreground transition-transform duration-200 ${profileOpen ? "rotate-180" : ""}`}
              >
                <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>

            <AnimatePresence>
              {profileOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.96 }}
                  transition={{ duration: 0.15, ease: [0.2, 0.8, 0.2, 1] }}
                  className="absolute bottom-full left-2.5 right-2.5 mb-2 glass-strong rounded-2xl shadow-elevated border border-border/60 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                      <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Sign out
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        {/* Mobile top bar */}
        <div className="lg:hidden glass-strong border-b border-border/60 px-4 py-3 flex items-center justify-between sticky top-0 z-30">
          <Logo />
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-secondary"
            aria-label="Open menu"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path d={mobileNavOpen ? "M6 6l12 12M6 18L18 6" : "M4 6h16M4 12h16M4 18h16"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {/* Mobile drawer */}
        <AnimatePresence>
          {mobileNavOpen && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="lg:hidden glass-strong border-b border-border/60 px-3 py-2 sticky top-[57px] z-20"
            >
              <nav className="space-y-1">
                {items.map((item) => {
                  const active = location.pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      preload="intent"
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium ${
                        active ? "bg-secondary text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      <span className={`h-5 w-5 ${active ? "text-primary" : ""}`}>{item.icon}</span>
                      {item.label}
                    </Link>
                  );
                })}
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-destructive"
                >
                  Sign out
                </button>
              </nav>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div
          key={location.pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
          className="max-w-6xl mx-auto p-5 md:p-10"
        >
          <Outlet />
        </motion.div>
      </main>
    </div>
  );
}
