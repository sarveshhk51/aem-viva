import { Link } from "@tanstack/react-router";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <Link to="/" className={`flex items-center gap-2 group ${className}`}>
      <div className="relative h-8 w-8 rounded-xl bg-[var(--gradient-primary)] shadow-soft flex items-center justify-center">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          className="text-primary-foreground"
        >
          <path
            d="M4 12c0-4.4 3.6-8 8-8s8 3.6 8 8M12 4v16M4 12h16"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
        </svg>
        <span
          className="absolute inset-0 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity"
          style={{ boxShadow: "var(--shadow-glow)" }}
        />
      </div>
      <span className="font-display font-semibold tracking-tight text-[17px]">
        Viva<span className="text-gradient">AI</span>
      </span>
    </Link>
  );
}
