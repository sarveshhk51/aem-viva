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

    const { error } = await supabaseAdmin.from("security_audit").insert({
      user_id: userId,
      event_type: eventType,
      ip_address: ip,
      user_agent: userAgent,
      metadata,
    });
  } catch (error) {
    console.error("[audit] Failed to log security event:", error);
  }
}
