import { useMemo } from "react";

/** Hash a string into a stable 0..n-1 bucket. */
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * Premium gradient palette — picked from the design system so avatars
 * always look on-brand. Each pair is (from, to) in oklch.
 */
const GRADIENTS: Array<[string, string]> = [
  ["oklch(0.62 0.20 255)", "oklch(0.55 0.22 280)"], // indigo
  ["oklch(0.66 0.18 200)", "oklch(0.58 0.20 230)"], // teal-blue
  ["oklch(0.70 0.18 150)", "oklch(0.60 0.18 180)"], // emerald
  ["oklch(0.72 0.18 60)", "oklch(0.62 0.20 30)"], // amber-rose
  ["oklch(0.66 0.20 330)", "oklch(0.58 0.22 300)"], // pink-violet
  ["oklch(0.70 0.16 100)", "oklch(0.60 0.18 130)"], // lime-emerald
  ["oklch(0.62 0.22 20)", "oklch(0.55 0.20 0)"], // coral
  ["oklch(0.66 0.18 260)", "oklch(0.55 0.20 290)"], // royal-violet
];

export function gradientFor(seed: string): string {
  const [a, b] = GRADIENTS[hash(seed) % GRADIENTS.length];
  return `linear-gradient(135deg, ${a} 0%, ${b} 100%)`;
}

export function initialsOf(name: string | null | undefined, fallback = "?"): string {
  const n = (name ?? "").trim();
  if (!n) return fallback;
  const parts = n.split(/\s+/).slice(0, 2);
  return parts.map((p) => p.charAt(0).toUpperCase()).join("");
}

interface AvatarProps {
  name?: string | null;
  email?: string | null;
  src?: string | null;
  size?: number;
  className?: string;
  ring?: boolean;
}

/**
 * Initials avatar with a deterministic gradient — zero-cost, always available.
 * Falls back to `src` when provided.
 */
export function Avatar({
  name,
  email,
  src,
  size = 36,
  className = "",
  ring = false,
}: AvatarProps) {
  const display = name?.trim() || email?.split("@")[0] || "—";
  const seed = email || display;
  const gradient = useMemo(() => gradientFor(seed), [seed]);
  const initials = initialsOf(display);
  const fontSize = Math.max(11, Math.round(size * 0.4));

  if (src) {
    return (
      <img
        src={src}
        alt={display}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className={`rounded-full object-cover shrink-0 ${
          ring ? "ring-2 ring-background" : ""
        } ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <div
      aria-label={display}
      className={`rounded-full flex items-center justify-center text-primary-foreground font-semibold shrink-0 select-none shadow-soft ${
        ring ? "ring-2 ring-background" : ""
      } ${className}`}
      style={{
        width: size,
        height: size,
        fontSize,
        background: gradient,
      }}
    >
      {initials}
    </div>
  );
}
