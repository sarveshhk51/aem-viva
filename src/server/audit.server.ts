/**
 * Security audit logger.
 *
 * The `security_audit` table is optional infrastructure. If it's missing or
 * the insert fails for any reason, we silently swallow the error — security
 * logging must NEVER break a request.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export async function logSecurityEvent(
  userId: string | null,
  eventType: string,
  metadata: Record<string, unknown> = {},
  request?: Request,
) {
  try {
    const ip = request?.headers?.get("x-forwarded-for") || "unknown";
    const userAgent = request?.headers?.get("user-agent") || "unknown";

    // Use a loosely-typed handle so the build doesn't fail when the
    // optional `security_audit` table isn't present in the generated types.
    const client = supabaseAdmin as unknown as {
      from: (t: string) => {
        insert: (row: Record<string, unknown>) => Promise<{ error: unknown }>;
      };
    };
    await client.from("security_audit").insert({
      user_id: userId,
      event_type: eventType,
      ip_address: ip,
      user_agent: userAgent,
      metadata,
    });
  } catch (error) {
    // Soft-fail: never break the request because of audit logging.
    console.warn("[audit] security event log skipped:", error);
  }
}
