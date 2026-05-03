import { useEffect, useState } from "react";

/**
 * Blocks the app on phones/tablets. Allows desktops/laptops only.
 * Detection: viewport width < 1024 OR coarse pointer + touch + small screen.
 */
export function DeviceGuard({ children }: { children: React.ReactNode }) {
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const check = () => {
      if (typeof window === "undefined") return;
      const ua = navigator.userAgent || "";
      const mobileUA = /iPhone|iPad|iPod|Android|Mobile|Tablet|Silk|Kindle|Opera Mini|IEMobile|webOS/i.test(ua);
      const small = window.innerWidth < 1024;
      const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
      const touch = (navigator.maxTouchPoints ?? 0) > 1;
      setBlocked(mobileUA || (small && coarse && touch) || small);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  if (blocked) {
    return (
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-background p-6 text-center">
        <div className="max-w-md">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Desktop or laptop required
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            This platform is accessible only on laptops or desktops. Please reopen
            VivaAI on a larger device with a keyboard and webcam.
          </p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
