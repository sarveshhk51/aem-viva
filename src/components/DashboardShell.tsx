import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useEffect, useState, type ReactNode } from "react";
import { Bell, ChevronDown, LogOut, Menu, X } from "lucide-react";
import { Logo } from "./Logo";
import { Aurora } from "./Aurora";
import { useAuth, displayName } from "@/lib/auth";

export interface NavItem {
  label: string;
  to: string;
  icon: ReactNode;
}

export interface NavSection {
  heading?: string;
  items: NavItem[];
}

interface DashboardShellProps {
  role: "student" | "faculty";
  /** Either flat items (legacy) or grouped sections. */
  items?: NavItem[];
  sections?: NavSection[];
}

export function DashboardShell({ role, items, sections }: DashboardShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, user, loading, hasRole, signOut } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const navSections: NavSection[] = sections ?? (items ? [{ items }] : []);
  const flatItems: NavItem[] = navSections.flatMap((s) => s.items);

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
  const firstName = name.split(" ")[0];

  const handleSignOut = async () => {
    await signOut();
    navigate({ to: "/" });
  };

  return (
    <div className="min-h-screen flex relative bg-surface">
      {role === "student" && <Aurora />}

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-64 flex-col sticky top-0 h-screen p-3">
        <div className="glass-strong rounded-3xl flex-1 flex flex-col shadow-soft border border-border/60">
          <div className="px-5 py-5 border-b border-border/40">
            <Logo />
          </div>

          <nav className="flex-1 p-2.5 space-y-4 overflow-y-auto">
            {navSections.map((section, sIdx) => (
              <div key={sIdx} className="space-y-1">
                {section.heading && (
                  <div className="px-3 pt-2 pb-1 text-[10px] font-semibold tracking-[0.14em] uppercase text-muted-foreground/70">
                    {section.heading}
                  </div>
                )}
                {section.items.map((item) => {
                  const active = location.pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      preload="intent"
                      className={`relative flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm font-medium transition-all duration-200 group ${
                        active
                          ? "text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId={`nav-bg-${role}`}
                          className="absolute inset-0 rounded-2xl shadow-glow"
                          style={{ background: "var(--gradient-primary)" }}
                          transition={{ type: "spring", bounce: 0.18, duration: 0.5 }}
                        />
                      )}
                      <span className="relative flex items-center gap-3 transition-transform duration-200 group-hover:translate-x-0.5">
                        <span className="h-5 w-5 flex items-center justify-center">
                          {item.icon}
                        </span>
                        {item.label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            ))}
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
              <ChevronDown
                className={`h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 ${profileOpen ? "rotate-180" : ""}`}
              />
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
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 flex flex-col">
        {/* Top navbar */}
        <div className="sticky top-0 z-30 glass-strong border-b border-border/60 px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              className="lg:hidden h-9 w-9 rounded-xl flex items-center justify-center hover:bg-secondary"
              aria-label="Open menu"
            >
              {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <div className="lg:hidden">
              <Logo />
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              aria-label="Notifications"
              className="relative h-10 w-10 rounded-xl flex items-center justify-center hover:bg-secondary/70 transition-colors group"
            >
              <Bell className="h-[18px] w-[18px] text-muted-foreground group-hover:text-foreground transition-colors" />
              <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-destructive ring-2 ring-background animate-pulse" />
            </button>
            <div className="hidden sm:block text-right leading-tight">
              <div className="text-[11px] text-muted-foreground">Hello,</div>
              <div className="text-sm font-semibold truncate max-w-[160px]">{firstName}</div>
            </div>
            <div className="h-9 w-9 rounded-full bg-[var(--gradient-primary)] flex items-center justify-center text-primary-foreground text-sm font-semibold shadow-soft">
              {initial}
            </div>
          </div>
        </div>

        {/* Mobile drawer */}
        <AnimatePresence>
          {mobileNavOpen && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="lg:hidden glass-strong border-b border-border/60 px-3 py-3 sticky top-[64px] z-20 space-y-3"
            >
              {navSections.map((section, sIdx) => (
                <div key={sIdx} className="space-y-1">
                  {section.heading && (
                    <div className="px-3 pt-1 pb-1 text-[10px] font-semibold tracking-[0.14em] uppercase text-muted-foreground/70">
                      {section.heading}
                    </div>
                  )}
                  {section.items.map((item) => {
                    const active = location.pathname === item.to;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        preload="intent"
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                          active
                            ? "bg-[var(--gradient-primary)] text-primary-foreground shadow-soft"
                            : "text-muted-foreground hover:bg-secondary"
                        }`}
                      >
                        <span className="h-5 w-5">{item.icon}</span>
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              ))}
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-destructive"
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div
          key={location.pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
          className="flex-1 max-w-7xl w-full mx-auto p-5 md:p-8"
        >
          <Outlet />
        </motion.div>
      </main>

      {/* keep flat items linter-happy */}
      {flatItems.length === 0 && null}
    </div>
  );
}
