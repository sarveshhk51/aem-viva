import { createFileRoute } from "@tanstack/react-router";

import { logSecurityEventFn } from "../server/audit.functions";

// This is a honeypot route. Any access to it is considered malicious.
export const Route = createFileRoute("/api/v1/admin/config")({
  loader: async () => {
    // Log the event
    await logSecurityEventFn({
      data: {
        userId: null,
        eventType: "honeypot_access",
        metadata: {
          path: "/api/v1/admin/config",
        },
      },
    });

    // Return a fake response or a 403
    throw new Response(
      JSON.stringify({
        error: "Access denied",
        code: "HONEYPOT_TRIGGERED",
      }),
      {
        status: 403,
        headers: { "Content-Type": "application/json" },
      },
    );
  },
});
