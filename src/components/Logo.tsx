import { Link } from "@tanstack/react-router";
import logoMark from "@/assets/vivaai-logo-mark.jpg";

interface LogoProps {
  className?: string;
  /** Render as a link (default) or static element. */
  asLink?: boolean;
  /** Show the "VivaAI" text next to the mark. */
  showText?: boolean;
  size?: number;
}

export function Logo({
  className = "",
  asLink = true,
  showText = true,
  size = 32,
}: LogoProps) {
  const inner = (
    <>
      <span
        className="relative inline-flex items-center justify-center rounded-xl overflow-hidden shadow-soft ring-1 ring-border/60 bg-background"
        style={{ height: size, width: size }}
      >
        <img
          src={logoMark}
          alt="VivaAI"
          className="h-full w-full object-cover"
          draggable={false}
        />
        <span
          aria-hidden
          className="absolute inset-0 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity"
          style={{ boxShadow: "var(--shadow-glow)" }}
        />
      </span>
      {showText && (
        <span className="font-display font-semibold tracking-tight text-[17px]">
          Viva<span className="text-gradient">AI</span>
        </span>
      )}
    </>
  );

  if (!asLink) {
    return (
      <div className={`flex items-center gap-2 group ${className}`}>{inner}</div>
    );
  }

  return (
    <Link to="/" className={`flex items-center gap-2 group ${className}`}>
      {inner}
    </Link>
  );
}
