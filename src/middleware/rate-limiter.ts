
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

// Simple in-memory rate limiter for server-side functions.
// In production, use Redis or a proper rate limiting service.
const REQUEST_LOGS = new Map<string, number[]>();
const LIMIT = 30; // 30 requests
const WINDOW = 60 * 1000; // per 1 minute

export const rateLimitMiddleware = createMiddleware().server(
  async ({ next }) => {
    const request = getRequest();
    // Get IP (this depends on the deployment platform, e.g. Vercel, Netlify)
    const ip = request?.headers?.get("x-forwarded-for") || "unknown";
    
    const now = Date.now();
    const timestamps = REQUEST_LOGS.get(ip) || [];
    
    // Filter out old timestamps
    const recentTimestamps = timestamps.filter(t => now - t < WINDOW);
    
    if (recentTimestamps.length >= LIMIT) {
      throw new Response("Too many requests. Please try again later.", {
        status: 429,
        headers: {
          "Retry-After": "60"
        }
      });
    }
    
    recentTimestamps.push(now);
    REQUEST_LOGS.set(ip, recentTimestamps);
    
    return next();
  }
);
