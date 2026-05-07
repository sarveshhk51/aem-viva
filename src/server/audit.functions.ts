import { createServerFn } from "@tanstack/react-start";
import { logSecurityEvent } from "./audit.server";
import { getRequest } from "@tanstack/react-start/server";

export const logSecurityEventFn = createServerFn({ method: "POST" })
  .inputValidator(
    (payload: { userId: string | null; eventType: string; metadata: Record<string, unknown> }) =>
      payload,
  )
  .handler(async ({ data: payload }) => {
    const request = getRequest();
    return await logSecurityEvent(payload.userId, payload.eventType, payload.metadata, request);
  });
