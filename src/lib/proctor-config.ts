/**
 * Proctor configuration — single source of truth for sampling parameters.
 * These mirror the columns on `tests` (proctor_fps, proctor_resize, proctor_confidence)
 * and provide safe defaults when a test row is missing them.
 *
 * The same shape is sent into the in-browser Proctor and rendered in the
 * faculty session HUD so both sides see identical settings.
 */
export interface ProctorConfig {
  /** Frames per second sampled by the detector. 0.5 = one frame every 2s. */
  fps: number;
  /** Square resize side fed into the model (px). */
  resize: number;
  /** Min confidence for a person/phone box to count. */
  confidence: number;
}

export const DEFAULT_PROCTOR_CONFIG: ProctorConfig = {
  fps: 0.5,
  resize: 416,
  confidence: 0.5,
};

export const PROCTOR_LIMITS = {
  fps: { min: 0.2, max: 2 },
  resize: { min: 224, max: 640 },
  confidence: { min: 0.3, max: 0.9 },
} as const;

export function clampProctorConfig(c: Partial<ProctorConfig>): ProctorConfig {
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  return {
    fps: clamp(c.fps ?? DEFAULT_PROCTOR_CONFIG.fps, PROCTOR_LIMITS.fps.min, PROCTOR_LIMITS.fps.max),
    resize: Math.round(
      clamp(
        c.resize ?? DEFAULT_PROCTOR_CONFIG.resize,
        PROCTOR_LIMITS.resize.min,
        PROCTOR_LIMITS.resize.max,
      ),
    ),
    confidence: clamp(
      c.confidence ?? DEFAULT_PROCTOR_CONFIG.confidence,
      PROCTOR_LIMITS.confidence.min,
      PROCTOR_LIMITS.confidence.max,
    ),
  };
}

export const PHONE_STRIKE_LIMIT = 2;
export const MULTI_PERSON_STRIKE_LIMIT = 3;

/** Event schema shared with the faculty live-view (transport-agnostic). */
export type ProctorEventKind = "phone" | "multi_person" | "no_person" | "heartbeat" | "reconnect";
