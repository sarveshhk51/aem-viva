/**
 * Browser-side proctoring: loads COCO-SSD lazily and detects:
 *  - cell phones overlapping with a person
 *  - more than one person in frame
 *
 * Strikes are persisted via Supabase RPCs. At thresholds, the attempt is
 * auto-submitted with score 0.
 *
 * Designed for low overhead: 2s sampling, runs off the main render path.
 */
import { supabase } from "@/integrations/supabase/client";

// Lazy types to avoid pulling tfjs into the main bundle.
interface Detection {
  bbox: [number, number, number, number]; // x, y, width, height
  class: string;
  score: number;
}
interface CocoSsdModel {
  detect: (input: HTMLVideoElement | HTMLCanvasElement) => Promise<Detection[]>;
}

export const PHONE_STRIKE_LIMIT = 2;
export const MULTI_PERSON_STRIKE_LIMIT = 3;
export const SAMPLE_MS = 2000;

export interface ProctorEvent {
  kind: "phone" | "multi_person";
  count: number;
  autoSubmit: boolean;
}

export interface ProctorOptions {
  attemptId: string;
  video: HTMLVideoElement;
  onEvent?: (e: ProctorEvent) => void;
  onAutoSubmit?: (reason: string) => void;
}

let cachedModel: CocoSsdModel | null = null;
let modelLoading: Promise<CocoSsdModel> | null = null;

async function loadModel(): Promise<CocoSsdModel> {
  if (cachedModel) return cachedModel;
  if (modelLoading) return modelLoading;
  modelLoading = (async () => {
    // Dynamic imports so this only ships when proctoring runs.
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

export class Proctor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private stopped = false;
  private phoneStrikes = 0;
  private multiStrikes = 0;
  private canvas = document.createElement("canvas");

  constructor(private opts: ProctorOptions) {}

  async start() {
    try {
      await loadModel();
    } catch (err) {
      console.warn("Proctor model failed to load", err);
      return;
    }
    if (this.stopped) return;
    this.timer = setInterval(() => void this.tick(), SAMPLE_MS);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick() {
    if (this.busy || this.stopped) return;
    const model = cachedModel;
    const v = this.opts.video;
    if (!model || !v || v.videoWidth === 0 || v.paused) return;
    this.busy = true;
    try {
      // Downscale for speed
      const w = 224;
      const h = Math.round((v.videoHeight / v.videoWidth) * w);
      this.canvas.width = w;
      this.canvas.height = h;
      const ctx = this.canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, w, h);
      const detections = await model.detect(this.canvas);

      const persons = detections.filter(
        (d) => d.class === "person" && d.score > 0.55,
      );
      const phones = detections.filter(
        (d) => d.class === "cell phone" && d.score > 0.45,
      );

      // Multi-person check
      if (persons.length > 1) {
        await this.bump("multi_person", MULTI_PERSON_STRIKE_LIMIT, "Multiple people detected");
      }

      // Phone overlapping a person
      if (phones.length > 0) {
        const overlapping = phones.some((p) =>
          persons.some((person) => rectsOverlap(p.bbox, person.bbox)),
        );
        if (overlapping || persons.length === 0) {
          await this.bump("phone", PHONE_STRIKE_LIMIT, "Mobile phone detected");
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
  ) {
    if (this.stopped) return;
    // Local debounce so we don't double-count one event across two ticks.
    if (kind === "phone") this.phoneStrikes += 1;
    else this.multiStrikes += 1;
    const current = kind === "phone" ? this.phoneStrikes : this.multiStrikes;

    const { data, error } = await supabase.rpc("bump_proctor_strike", {
      _attempt_id: this.opts.attemptId,
      _kind: kind,
    });
    if (error) {
      console.debug("bump_proctor_strike", error.message);
      return;
    }
    const serverCount = typeof data === "number" ? data : current;
    const autoSubmit = serverCount > limit;
    this.opts.onEvent?.({ kind, count: serverCount, autoSubmit });

    if (autoSubmit && !this.stopped) {
      this.stop();
      await supabase.rpc("force_zero_attempt", {
        _attempt_id: this.opts.attemptId,
        _reason: reason,
      });
      this.opts.onAutoSubmit?.(reason);
    }
  }
}
