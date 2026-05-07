import { createStart, createMiddleware } from "@tanstack/react-start";

/**
 * Sets baseline security response headers on every server response.
 * Defense-in-depth against XSS, clickjacking, MIME sniffing, and referrer leakage.
 */
const securityHeadersMiddleware = createMiddleware().server(
  async ({ next }) => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const request = getRequest();
    const url = new URL(request?.url || "");
    const suspiciousPaths = [".env", "wp-admin", "config.php", "xmlrpc.php"];
    
    if (suspiciousPaths.some(p => url.pathname.includes(p))) {
      const { logSecurityEvent } = await import("@/server/audit.server");
      await logSecurityEvent(null, "suspicious_path_accessed", { path: url.pathname }, request);
      return new Response("Forbidden", { status: 403 });
    }

    const result = await next();
    const headers = (result as { response?: { headers?: Headers } }).response
      ?.headers;
    if (headers && typeof headers.set === "function") {
      // Allow Supabase + Lovable AI + WebRTC (mic/cam) + WS for realtime + blob/data URLs for parsed snapshots/images.
      headers.set(
        "Content-Security-Policy",
        [
          "default-src 'self'",
          "base-uri 'self'",
          "frame-ancestors 'none'",
          "object-src 'none'",
          "img-src 'self' data: blob: https:",
          "media-src 'self' blob: data:",
          "font-src 'self' data:",
          "style-src 'self' 'unsafe-inline'",
          // 'unsafe-eval' is required by tfjs/wasm-backed coco-ssd. 'unsafe-inline' is needed by Vite's runtime hydration script.
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
          "worker-src 'self' blob:",
          "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://ai.gateway.lovable.dev",
        ].join("; "),
      );
      headers.set("X-Frame-Options", "DENY");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
      headers.set("Permissions-Policy", "geolocation=(), payment=()");
      headers.set(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    return result;
  },
);

export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeadersMiddleware],
}));
