/**
 * Browser-side proctoring with configurable sampling.
 *
 * Pipeline: getUserMedia → canvas resize → COCO-SSD (lite_mobilenet_v2)
 * → IoU-overlap rule → strike RPC → optional auto-zero submission.
 *
 * Resilience:
 *  - Strike RPC failures retry with exponential backoff.
 *  - On `online`/`visibilitychange` we emit a `reconnect` event and resume
 *    the next tick on schedule (model + interval persist across drops).
 *  - Every event is also written to `proctor_events` for the faculty timeline.
 *
 * Designed to keep the main thread responsive: lazy dynamic imports, low
 * sample rate, sub-512px frames.
 */
import { supabase } from "@/integrations/supabase/client";
import {
  clampProctorConfig,
  DEFAULT_PROCTOR_CONFIG,
  MULTI_PERSON_STRIKE_LIMIT,
  PHONE_STRIKE_LIMIT,
  type ProctorConfig,
  type ProctorEventKind,
} from "./proctor-config";

export {
  PHONE_STRIKE_LIMIT,
  MULTI_PERSON_STRIKE_LIMIT,
  type ProctorConfig,
  type ProctorEventKind,
} from "./proctor-config";

interface Detection {
  bbox: [number, number, number, number];
  class: string;
  score: number;
}
interface CocoSsdModel {
  detect: (input: HTMLVideoElement | HTMLCanvasElement) => Promise<Detection[]>;
}

export interface ProctorEvent {
  kind: "phone" | "multi_person";
  count: number;
  autoSubmit: boolean;
}

export interface ProctorOptions {
  attemptId: string;
  video: HTMLVideoElement;
  config?: Partial<ProctorConfig>;
  onEvent?: (e: ProctorEvent) => void;
  onAutoSubmit?: (reason: string) => void;
  onConnectionChange?: (state: "online" | "offline" | "reconnecting") => void;
}

let cachedModel: CocoSsdModel | null = null;
let modelLoading: Promise<CocoSsdModel> | null = null;

async function loadModel(): Promise<CocoSsdModel> {
  if (cachedModel) return cachedModel;
  if (modelLoading) return modelLoading;
  modelLoading = (async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.ready();
    const cocoSsd = await import("@tensorflow-models/coco-ssd");
    const model = (await cocoSsd.load({ base: "lite_mobilenet_v2" })) as CocoSsdModel;
    cachedModel = model;
    return model;
  })();
  return modelLoading;
}

function rectsOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  const [ax, ay, aw, ah] = a;
  const [bx, by, bw, bh] = b;
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, i)));
    }
  }
  throw lastErr;
}

export class Proctor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private stopped = false;
  private phoneStrikes = 0;
  private multiStrikes = 0;
  private canvas = document.createElement("canvas");
  private config: ProctorConfig;
  private connState: "online" | "offline" | "reconnecting" = "online";

  constructor(private opts: ProctorOptions) {
    this.config = clampProctorConfig(opts.config ?? DEFAULT_PROCTOR_CONFIG);
  }

  async start() {
    try {
      await loadModel();
    } catch (err) {
      console.warn("Proctor model failed to load", err);
      return;
    }
    if (this.stopped) return;

    const intervalMs = Math.max(500, Math.round(1000 / this.config.fps));
    this.timer = setInterval(() => void this.tick(), intervalMs);

    // Heartbeat every 15s — gives faculty a "student is online" signal.
    this.heartbeatTimer = setInterval(() => void this.logEvent("heartbeat"), 15000);
    void this.logEvent("heartbeat");

    window.addEventListener("online", this.handleOnline);
    window.addEventListener("offline", this.handleOffline);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.timer = null;
    this.heartbeatTimer = null;
    window.removeEventListener("online", this.handleOnline);
    window.removeEventListener("offline", this.handleOffline);
  }

  getConfig(): ProctorConfig {
    return this.config;
  }

  private handleOnline = () => {
    if (this.stopped) return;
    this.connState = "online";
    this.opts.onConnectionChange?.("online");
    void this.logEvent("reconnect");
  };

  private handleOffline = () => {
    if (this.stopped) return;
    this.connState = "offline";
    this.opts.onConnectionChange?.("offline");
  };

  private async logEvent(
    kind: ProctorEventKind,
    extra: {
      confidence?: number;
      person_count?: number;
      phone_count?: number;
      snapshot_path?: string;
    } = {},
  ) {
    try {
      await supabase.from("proctor_events").insert({
        attempt_id: this.opts.attemptId,
        kind,
        confidence: extra.confidence ?? null,
        person_count: extra.person_count ?? null,
        phone_count: extra.phone_count ?? null,
        snapshot_path: extra.snapshot_path ?? null,
      });
    } catch {
      // Non-fatal: keep proctoring even if logging fails.
    }
  }

  private async tick() {
    if (this.busy || this.stopped) return;
    const model = cachedModel;
    const v = this.opts.video;
    if (!model || !v || v.videoWidth === 0 || v.paused) return;
    this.busy = true;
    try {
      const w = this.config.resize;
      const h = Math.round((v.videoHeight / v.videoWidth) * w);
      this.canvas.width = w;
      this.canvas.height = h;
      const ctx = this.canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, w, h);
      const detections = await model.detect(this.canvas);

      const persons = detections.filter(
        (d) => d.class === "person" && d.score > this.config.confidence,
      );
      const phones = detections.filter(
        (d) => d.class === "cell phone" && d.score > Math.max(0.3, this.config.confidence - 0.1),
      );

      if (persons.length > 1) {
        const conf = persons.slice(0, 2).reduce((s, p) => s + p.score, 0) / 2;
        await this.bump("multi_person", MULTI_PERSON_STRIKE_LIMIT, "Multiple people detected", {
          confidence: conf,
          person_count: persons.length,
          phone_count: phones.length,
        });
      }

      if (phones.length > 0) {
        const overlapping = phones.some((p) =>
          persons.some((person) => rectsOverlap(p.bbox, person.bbox)),
        );
        if (overlapping || persons.length === 0) {
          const conf = phones[0].score;
          await this.bump("phone", PHONE_STRIKE_LIMIT, "Mobile phone detected", {
            confidence: conf,
            person_count: persons.length,
            phone_count: phones.length,
          });
        }
      }
    } catch (err) {
      console.debug("Proctor tick error", err);
    } finally {
      this.busy = false;
    }
  }

  private async bump(
    kind: "phone" | "multi_person",
    limit: number,
    reason: string,
    extra: { confidence?: number; person_count?: number; phone_count?: number },
  ) {
    if (this.stopped) return;
    if (kind === "phone") this.phoneStrikes += 1;
    else this.multiStrikes += 1;
    const localCount = kind === "phone" ? this.phoneStrikes : this.multiStrikes;

    let serverCount = localCount;
    try {
      const data = await withRetry<number | null>(async () => {
        const res = await supabase.rpc("bump_proctor_strike", {
          _attempt_id: this.opts.attemptId,
          _kind: kind,
        });
        if (res.error) throw res.error;
        return typeof res.data === "number" ? res.data : null;
      });
      if (typeof data === "number") serverCount = data;
    } catch (err) {
      console.debug("bump_proctor_strike failed after retries", err);
    }

    void this.logEvent(kind as ProctorEventKind, extra);

    const autoSubmit = serverCount > limit;
    this.opts.onEvent?.({ kind, count: serverCount, autoSubmit });

    if (autoSubmit && !this.stopped) {
      this.stop();
      try {
        await withRetry(async () => {
          const res = await supabase.rpc("force_zero_attempt", {
            _attempt_id: this.opts.attemptId,
            _reason: reason,
          });
          if (res.error) throw res.error;
          return res.data;
        });
      } catch (err) {
        console.error("force_zero_attempt failed", err);
      }
      this.opts.onAutoSubmit?.(reason);
    }
  }
}
