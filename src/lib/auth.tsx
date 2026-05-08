import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type AppRole = "student" | "faculty" | "admin";

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  roles: AppRole[];
  loading: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  hasRole: (role: AppRole) => boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/**
 * Per-tab marker that proves "this tab actually logged in".
 * Stored in sessionStorage so it is cleared automatically on tab close.
 * When the supabase client (which uses localStorage) restores a session
 * but no tab marker exists, we treat it as a stale auto-login and force sign-out.
 */
const TAB_KEY = "vivaai.tab.session";
const SESSION_TOKEN_KEY = "vivaai.session.token";

function getOrCreateTabMarker(): string {
  if (typeof window === "undefined") return "";
  try {
    let v = window.sessionStorage.getItem(TAB_KEY);
    if (!v) {
      v = crypto.randomUUID();
      window.sessionStorage.setItem(TAB_KEY, v);
    }
    return v;
  } catch {
    return "";
  }
}

function hasTabMarker(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return !!window.sessionStorage.getItem(TAB_KEY);
  } catch {
    return false;
  }
}

function clearTabMarker() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(TAB_KEY);
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

function getTabSessionToken(): string {
  if (typeof window === "undefined") return "";
  try {
    let v = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (!v) {
      v = crypto.randomUUID();
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, v);
    }
    return v;
  } catch {
    return "";
  }
}

async function getFingerprint(): Promise<string> {
  if (typeof window === "undefined") return "server";
  try {
    const payload = [
      navigator.userAgent,
      navigator.language,
      screen.colorDepth,
      screen.width + "x" + screen.height,
      new Date().getTimezoneOffset(),
    ].join("|");
    const msgUint8 = new TextEncoder().encode(payload);
    const hashBuffer = await crypto.subtle.digest("SHA-256", msgUint8);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return "unknown";
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);
  const sessionGuardTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastUidRef = useRef<string | null>(null);
  const fingerprintRef = useRef<string | null>(null);

  const loadUserContext = useCallback(async (uid: string) => {
    const [{ data: prof }, { data: roleRows }] = await Promise.all([
      supabase.from("profiles").select("id,email,full_name,avatar_url").eq("id", uid).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", uid),
    ]);
    setProfile((prof as Profile) ?? null);
    setRoles((roleRows ?? []).map((r: { role: AppRole }) => r.role));
  }, []);

  /** Hard sign-out that clears all client state. */
  const signOut = useCallback(async () => {
    const token = (() => {
      try {
        return window.sessionStorage.getItem(SESSION_TOKEN_KEY) ?? "";
      } catch {
        return "";
      }
    })();
    if (token) {
      try {
        await supabase.rpc("release_active_session", { _token: token });
      } catch {
        /* ignore */
      }
    }
    clearTabMarker();
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setRoles([]);
  }, []);

  /** Claim this tab as the active session for the given user. */
  const claimSession = useCallback(async (_uid: string) => {
    const token = getTabSessionToken();
    if (!token) return;
    // Fingerprint is a SOFT signal — computed and logged, but never sent as a
    // hard binding param to the backend. Hard binding produced false-positive
    // sign-outs when users moved between networks/devices.
    try {
      const fingerprint = await getFingerprint();
      fingerprintRef.current = fingerprint;
    } catch {
      /* ignore */
    }
    try {
      await supabase.rpc("claim_active_session", {
        _token: token,
        _user_agent:
          typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 200) : undefined,
      });
    } catch (e) {
      // Soft-fail: do NOT crash UI when single-device tracking is unavailable.
      console.warn("[auth] claim_active_session failed (non-fatal)", e);
    }
  }, []);

  /** Verify this tab still owns the active session; sign out otherwise. */
  const verifySession = useCallback(async () => {
    const token = getTabSessionToken();
    if (!token) return;
    try {
      const { data, error } = await supabase.rpc("is_session_active", {
        _token: token,
      });
      if (error) {
        // Backend unavailable / function signature mismatch — log and bail,
        // never sign the user out on infrastructure errors.
        console.warn("[auth] is_session_active error (non-fatal)", error);
        return;
      }
      if (data === false) {
        // Another device explicitly took over this account.
        await signOut();
      }
    } catch (e) {
      console.warn("[auth] verifySession failed (non-fatal)", e);
    }
  }, [signOut]);

  useEffect(() => {
    // Listener FIRST, then getSession — required pattern.
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // SECURITY: kill auto-login from a previous browser session.
      // Only accept the supabase-restored session if this tab owns a marker
      // (i.e. the user actually signed in inside this tab).
      if (s?.user && event === "INITIAL_SESSION" && !hasTabMarker()) {
        setTimeout(() => {
          void supabase.auth.signOut();
        }, 0);
        setSession(null);
        setProfile(null);
        setRoles([]);
        setLoading(false);
        return;
      }

      setSession(s);
      if (s?.user) {
        // Mark this tab as authenticated.
        getOrCreateTabMarker();
        const isNewLogin = event === "SIGNED_IN" && lastUidRef.current !== s.user.id;
        lastUidRef.current = s.user.id;
        setTimeout(() => {
          void loadUserContext(s.user.id);
          if (isNewLogin || event === "SIGNED_IN") {
            void claimSession(s.user.id);
          }
        }, 0);
      } else {
        lastUidRef.current = null;
        setProfile(null);
        setRoles([]);
      }
    });

    void supabase.auth.getSession().then(({ data: { session: s } }) => {
      // SECURITY: same guard as above for the initial getSession call.
      if (s?.user && !hasTabMarker()) {
        void supabase.auth.signOut();
        setSession(null);
        setLoading(false);
        return;
      }
      setSession(s);
      if (s?.user) {
        lastUidRef.current = s.user.id;
        void loadUserContext(s.user.id).finally(() => setLoading(false));
        // re-assert ownership for this tab
        void claimSession(s.user.id);
      } else {
        setLoading(false);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, [loadUserContext, claimSession]);

  // Inject Supabase access token into every server function call.
  // TanStack `createServerFn` calls hit `/_serverFn/...` — without this
  // interceptor, the `requireSupabaseAuth` middleware rejects them with 401.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as { __vivaFetchPatched?: boolean };
    if (w.__vivaFetchPatched) return;
    w.__vivaFetchPatched = true;

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      try {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : (input as Request).url;
        if (url && url.includes("/_serverFn/")) {
          const { data } = await supabase.auth.getSession();
          const token = data.session?.access_token;
          if (token) {
            const headers = new Headers(
              init?.headers ?? (input instanceof Request ? input.headers : undefined),
            );
            if (!headers.has("authorization")) {
              headers.set("Authorization", `Bearer ${token}`);
            }
            return originalFetch(input, { ...(init ?? {}), headers });
          }
        }
      } catch (e) {
        console.warn("[auth] fetch interceptor error", e);
      }
      return originalFetch(input, init);
    };
  }, []);

  // Periodic single-device check ONLY.
  // NOTE: We intentionally do NOT sign out on `beforeunload`/`pagehide` —
  // doing so cancels in-flight server-function requests and produces 401s.
  // The sessionStorage tab marker already clears on tab close, so the next
  // open of the tab will not auto-restore the session.
  useEffect(() => {
    if (!session?.user) {
      if (sessionGuardTimer.current) {
        clearInterval(sessionGuardTimer.current);
        sessionGuardTimer.current = null;
      }
      return;
    }
    sessionGuardTimer.current = setInterval(() => {
      void verifySession();
    }, 30_000);

    return () => {
      if (sessionGuardTimer.current) clearInterval(sessionGuardTimer.current);
      sessionGuardTimer.current = null;
    };
  }, [session, verifySession]);

  const refreshProfile = useCallback(async () => {
    if (session?.user) await loadUserContext(session.user.id);
  }, [session, loadUserContext]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      roles,
      loading,
      signOut,
      refreshProfile,
      hasRole: (r) => roles.includes(r),
    }),
    [session, profile, roles, loading, signOut, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

/** Display-name resolution: full_name (from signup) > email local-part. NEVER fallback to a fake name. */
export function displayName(profile: Profile | null, email?: string | null) {
  const name = profile?.full_name?.trim();
  if (name) return name;
  const e = profile?.email ?? email ?? "";
  return e ? e.split("@")[0] : "—";
}
