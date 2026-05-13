import { createStart, createMiddleware } from "@tanstack/react-start";

/**
 * Sets baseline security response headers on every server response.
 * Defense-in-depth against XSS, clickjacking, MIME sniffing, and referrer leakage.
 */
const securityHeadersMiddleware = createMiddleware().server(async ({ next }) => {
  const { getRequest } = await import("@tanstack/react-start/server");
  const request = getRequest();
  const url = new URL(request?.url || "");
  const suspiciousPaths = [".env", "wp-admin", "config.php", "xmlrpc.php"];

  if (suspiciousPaths.some((p) => url.pathname.includes(p))) {
    const { logSecurityEvent } = await import("@/server/audit.server");
    await logSecurityEvent(null, "suspicious_path_accessed", { path: url.pathname }, request);
    return new Response("Forbidden", { status: 403 });
  }

  const result = await next();
  const headers = (result as { response?: { headers?: Headers } }).response?.headers;
  if (headers && typeof headers.set === "function") {
    // CSP intentionally removed to allow connections to the backend API from any origin
    // configured at runtime. Other defense-in-depth headers remain in place.
    headers.set("X-Frame-Options", "DENY");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Permissions-Policy", "geolocation=(), payment=()");
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return result;
});

export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeadersMiddleware],
}));
