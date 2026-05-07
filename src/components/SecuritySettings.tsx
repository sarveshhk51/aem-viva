import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Shield, Key, Smartphone, AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";

export function SecuritySettings() {
  const { user } = useAuth();
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [mfaToken, setMfaToken] = useState("");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeFactors, setActiveFactors] = useState<any[]>([]);

  useEffect(() => {
    fetchMfaStatus();
  }, []);

  async function fetchMfaStatus() {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) {
      console.error("Error fetching MFA factors:", error);
      return;
    }
    const verifiedFactors = data.all.filter((f) => f.status === "verified");
    setActiveFactors(verifiedFactors);
    setMfaEnabled(verifiedFactors.length > 0);
  }

  async function startMfaEnrollment() {
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        issuer: "VivaAI",
        friendlyName: "My Authenticator",
      });

      if (error) throw error;

      setFactorId(data.id);
      setQrCode(data.totp.qr_code);
    } catch (err: any) {
      toast.error(err.message || "Failed to start MFA enrollment");
    } finally {
      setLoading(false);
    }
  }

  async function verifyMfa() {
    if (!factorId) return;
    setLoading(true);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId,
        code: mfaToken,
      });

      if (error) throw error;

      toast.success("MFA successfully enabled!");
      setQrCode(null);
      setMfaToken("");
      fetchMfaStatus();
    } catch (err: any) {
      toast.error(err.message || "Invalid verification code");
    } finally {
      setLoading(false);
    }
  }

  async function unenrollMfa(id: string) {
    if (!confirm("Are you sure you want to disable MFA? This reduces your account security."))
      return;
    setLoading(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: id });
      if (error) throw error;
      toast.success("MFA disabled.");
      fetchMfaStatus();
    } catch (err: any) {
      toast.error(err.message || "Failed to disable MFA");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-8">
      <section className="glass-strong rounded-3xl p-6 border border-border/60">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 rounded-xl bg-primary/10 text-primary">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl font-display font-semibold">Security Health</h2>
            <p className="text-sm text-muted-foreground">
              Monitor and manage your account security.
            </p>
          </div>
        </div>

        <div className="grid gap-4">
          <div
            className={`p-4 rounded-2xl border flex items-center justify-between ${mfaEnabled ? "bg-emerald-500/5 border-emerald-500/20" : "bg-amber-500/5 border-amber-500/20"}`}
          >
            <div className="flex items-center gap-4">
              <div
                className={`p-2.5 rounded-xl ${mfaEnabled ? "bg-emerald-500/10 text-emerald-500" : "bg-amber-500/10 text-amber-500"}`}
              >
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <div className="font-semibold text-sm">Two-Factor Authentication (MFA)</div>
                <div className="text-xs text-muted-foreground">
                  {mfaEnabled
                    ? "Your account is protected by an extra layer of security."
                    : "Add an extra layer of security to your account using an authenticator app."}
                </div>
              </div>
            </div>
            {mfaEnabled ? (
              <div className="flex items-center gap-2 text-emerald-500 text-xs font-medium">
                <CheckCircle2 className="h-4 w-4" />
                Active
              </div>
            ) : (
              <div className="flex items-center gap-2 text-amber-500 text-xs font-medium">
                <AlertTriangle className="h-4 w-4" />
                Recommended
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="glass-strong rounded-3xl p-6 border border-border/60">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 rounded-xl bg-accent text-accent-foreground">
            <Smartphone className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-display font-semibold">Authenticator App</h2>
        </div>

        {activeFactors.length > 0 ? (
          <div className="space-y-4">
            {activeFactors.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between p-4 rounded-2xl glass border border-border/40"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-secondary">
                    <Key className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <div>
                    <div className="text-sm font-medium">{f.friendly_name || "Authenticator"}</div>
                    <div className="text-[10px] text-muted-foreground uppercase tracking-wider">
                      Added on {new Date(f.created_at).toLocaleDateString()}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => unenrollMfa(f.id)}
                  disabled={loading}
                  className="p-2 rounded-xl hover:bg-destructive/10 text-destructive transition-colors disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        ) : qrCode ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center gap-6 py-4"
          >
            <div className="p-4 bg-white rounded-2xl shadow-elevated">
              <img src={qrCode} alt="MFA QR Code" className="h-48 w-48" />
            </div>
            <div className="max-w-xs text-center space-y-4">
              <p className="text-sm text-muted-foreground">
                Scan this QR code with your authenticator app (Google Authenticator, Authy, etc.)
                and enter the 6-digit code.
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={mfaToken}
                  onChange={(e) => setMfaToken(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className="w-full px-4 py-3 rounded-xl bg-surface border border-border text-center font-mono text-lg tracking-[0.5em] focus:outline-none focus:border-primary transition-all"
                />
                <button
                  onClick={verifyMfa}
                  disabled={loading || mfaToken.length !== 6}
                  className="px-6 py-3 rounded-xl bg-foreground text-background text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  Verify
                </button>
              </div>
              <button
                onClick={() => setQrCode(null)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                Cancel setup
              </button>
            </div>
          </motion.div>
        ) : (
          <button
            onClick={startMfaEnrollment}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-foreground text-background text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            <Smartphone className="h-4 w-4" />
            Set up authenticator
          </button>
        )}
      </section>
    </div>
  );
}
