import logoFull from "@/assets/vivaai-logo-full.png";

interface BrandLogoProps {
  /** Tailwind size class for the logo container, e.g. "h-40 w-40". */
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}

const SIZE_MAP: Record<NonNullable<BrandLogoProps["size"]>, string> = {
  sm: "h-20 w-20 rounded-2xl p-3",
  md: "h-28 w-28 rounded-3xl p-4",
  lg: "h-36 w-36 rounded-[2rem] p-5",
  xl: "h-44 w-44 rounded-[2.25rem] p-6",
};

/**
 * Premium glassmorphic showcase card for the full VivaAI wordmark logo.
 * Used on landing & auth screens.
 */
export function BrandLogo({ size = "lg", className = "" }: BrandLogoProps) {
  return (
    <div
      className={`relative inline-flex items-center justify-center ${SIZE_MAP[size]} ${className}`}
      style={{
        background:
          "linear-gradient(135deg, oklch(1 0 0 / 0.75) 0%, oklch(0.97 0.02 255 / 0.55) 100%)",
        backdropFilter: "blur(24px) saturate(180%)",
        WebkitBackdropFilter: "blur(24px) saturate(180%)",
        boxShadow:
          "0 1px 0 0 oklch(1 0 0 / 0.6) inset, 0 -1px 0 0 oklch(0.6 0.18 255 / 0.08) inset, 0 20px 60px -20px oklch(0.55 0.22 270 / 0.35), 0 8px 24px -8px oklch(0.62 0.2 255 / 0.25)",
        border: "1px solid oklch(1 0 0 / 0.55)",
      }}
    >
      {/* Specular highlight */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-70"
        style={{
          background:
            "radial-gradient(120% 80% at 30% 0%, oklch(1 0 0 / 0.55) 0%, transparent 55%)",
        }}
      />
      {/* Soft color halo */}
      <span
        aria-hidden
        className="pointer-events-none absolute -inset-2 rounded-[inherit] -z-10 blur-2xl opacity-60"
        style={{
          background:
            "radial-gradient(60% 60% at 50% 50%, oklch(0.62 0.2 255 / 0.45) 0%, transparent 70%)",
        }}
      />
      <img
        src={logoFull}
        alt="VivaAI"
        className="relative h-full w-full object-contain drop-shadow-[0_4px_12px_oklch(0.55_0.22_270/0.25)]"
        draggable={false}
      />
    </div>
  );
}
