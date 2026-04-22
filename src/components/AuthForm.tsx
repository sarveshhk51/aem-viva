import { useState, type FormEvent } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link, useNavigate } from "@tanstack/react-router";
import { Logo } from "./Logo";

interface AuthFormProps {
  role: "student" | "faculty";
}

export function AuthForm({ role }: AuthFormProps) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const otherRole = role === "student" ? "faculty" : "student";
  const heading =
    role === "student" ? "Welcome, Student" : "Welcome, Faculty";
  const subheading =
    role === "student"
      ? "Join classrooms and take AI-powered viva tests."
      : "Create classrooms and conduct intelligent assessments.";

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.toLowerCase().endsWith("@vit.edu")) {
      setError("Please use your @vit.edu institutional email.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (mode === "signup" && name.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }

    setLoading(true);
    // Simulated auth — backend wiring happens when Lovable Cloud is enabled.
    setTimeout(() => {
      setLoading(false);
      navigate({ to: role === "student" ? "/student" : "/faculty" });
    }, 700);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-hero px-6 py-16 relative overflow-hidden">
      <div className="absolute inset-0 grid-pattern pointer-events-none" />

      <div className="relative w-full max-w-[420px]">
        <div className="flex justify-center mb-8">
          <Logo />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="glass-strong rounded-3xl p-8 shadow-elevated"
        >
          <div className="text-center mb-6">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-accent text-accent-foreground mb-4">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              {role === "student" ? "Student Portal" : "Faculty Portal"}
            </div>
            <h1 className="text-2xl font-display font-semibold tracking-tight">
              {heading}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">{subheading}</p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-secondary mb-6">
            {(["login", "signup"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`relative text-sm font-medium py-2 rounded-lg transition-colors ${
                  mode === m ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                {mode === m && (
                  <motion.span
                    layoutId={`tab-${role}`}
                    className="absolute inset-0 bg-background rounded-lg shadow-soft"
                    transition={{ type: "spring", bounce: 0.2, duration: 0.5 }}
                  />
                )}
                <span className="relative">
                  {m === "login" ? "Sign in" : "Sign up"}
                </span>
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <AnimatePresence mode="popLayout">
              {mode === "signup" && (
                <motion.div
                  key="name"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.25 }}
                >
                  <Field
                    label="Full name"
                    type="text"
                    value={name}
                    onChange={setName}
                    placeholder="Ada Lovelace"
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <Field
              label="Institutional email"
              type="email"
              value={email}
              onChange={setEmail}
              placeholder="you@vit.edu"
              autoComplete="email"
            />
            <Field
              label="Password"
              type="password"
              value={password}
              onChange={setPassword}
              placeholder="••••••••"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />

            <AnimatePresence>
              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="text-xs text-destructive font-medium px-1"
                >
                  {error}
                </motion.p>
              )}
            </AnimatePresence>

            <motion.button
              whileTap={{ scale: 0.98 }}
              type="submit"
              disabled={loading}
              className="w-full mt-2 inline-flex items-center justify-center gap-2 text-sm font-medium px-4 py-3 rounded-xl text-primary-foreground bg-foreground hover:opacity-90 transition-opacity disabled:opacity-60"
            >
              {loading ? (
                <span className="inline-block h-4 w-4 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
              ) : (
                <>
                  {mode === "login" ? "Sign in" : "Create account"}
                  <span aria-hidden>→</span>
                </>
              )}
            </motion.button>
          </form>

          <p className="mt-6 text-center text-xs text-muted-foreground">
            Are you a {otherRole}?{" "}
            <Link
              to={otherRole === "student" ? "/login/student" : "/login/faculty"}
              className="text-foreground font-medium hover:underline"
            >
              Switch portal
            </Link>
          </p>
        </motion.div>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Only <span className="font-medium text-foreground">@vit.edu</span> emails
          are permitted.
        </p>
      </div>
    </div>
  );
}

function Field({
  label,
  type,
  value,
  onChange,
  placeholder,
  autoComplete,
}: {
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete?: string;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-muted-foreground mb-1.5 px-1">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="w-full px-4 py-3 rounded-xl bg-surface border border-border text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/10 transition-all"
        required
      />
    </label>
  );
}
