/**
 * Exam Lockdown — blocks cheating vectors during an active test.
 *
 * Blocks:
 *  - Right-click (contextmenu)
 *  - Copy / Cut / Paste clipboard events
 *  - Keyboard shortcuts: Ctrl+C, Ctrl+V, Ctrl+A, Ctrl+X, Ctrl+Tab,
 *    Ctrl+Shift+I, Ctrl+Shift+J, Ctrl+U, F12
 *  - Text selection via CSS `user-select: none`
 *  - Best-effort dev-tools detection (size heuristic)
 *
 * Usage:
 *   const cleanup = activateLockdown(onDevToolsDetected);
 *   // ... when test ends:
 *   cleanup();
 */

type DevToolsCallback = () => void;

const BLOCKED_COMBOS: Array<{
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  meta?: boolean;
}> = [
  // Copy / Cut / Paste / Select-all
  { key: "c", ctrl: true },
  { key: "x", ctrl: true },
  { key: "v", ctrl: true },
  { key: "a", ctrl: true },
  // Mac equivalents (meta key)
  { key: "c", meta: true },
  { key: "x", meta: true },
  { key: "v", meta: true },
  { key: "a", meta: true },
  // Dev tools
  { key: "I", ctrl: true, shift: true },
  { key: "i", ctrl: true, shift: true },
  { key: "J", ctrl: true, shift: true },
  { key: "j", ctrl: true, shift: true },
  { key: "u", ctrl: true },
  { key: "U", ctrl: true },
  { key: "u", meta: true },
  // Tab switching
  { key: "Tab", ctrl: true },
  { key: "Tab", meta: true },
];

function matchesCombo(
  e: KeyboardEvent,
  combo: (typeof BLOCKED_COMBOS)[number],
): boolean {
  if (e.key !== combo.key) return false;
  if (combo.ctrl && !e.ctrlKey) return false;
  if (combo.shift && !e.shiftKey) return false;
  if (combo.meta && !e.metaKey) return false;
  return true;
}

export function activateLockdown(
  onDevToolsDetected?: DevToolsCallback,
): () => void {
  const handlers: Array<{ target: EventTarget; event: string; fn: EventListener }> = [];

  function on<K extends keyof DocumentEventMap>(
    target: Document | Window,
    event: K,
    fn: (e: DocumentEventMap[K]) => void,
  ) {
    const wrapped = fn as EventListener;
    target.addEventListener(event as string, wrapped, { capture: true });
    handlers.push({ target, event: event as string, fn: wrapped });
  }

  // 1. Block right-click
  on(document, "contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  // 2. Block clipboard events
  on(document, "copy", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  on(document, "cut", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  on(document, "paste", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  // 3. Block keyboard shortcuts
  on(document, "keydown", (e) => {
    // F12
    if (e.key === "F12") {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Check combos
    for (const combo of BLOCKED_COMBOS) {
      if (matchesCombo(e, combo)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
  });

  // 4. CSS user-select: none
  const prevUserSelect = document.body.style.userSelect;
  const prevWebkitUserSelect = (document.body.style as unknown as Record<string, string>)[
    "webkitUserSelect"
  ];
  document.body.style.userSelect = "none";
  (document.body.style as unknown as Record<string, string>)["webkitUserSelect"] = "none";

  // 5. Best-effort dev tools detection (size heuristic)
  let devToolsTimer: ReturnType<typeof setInterval> | null = null;
  if (onDevToolsDetected) {
    let alreadyFired = false;
    devToolsTimer = setInterval(() => {
      if (alreadyFired) return;
      const widthThreshold = window.outerWidth - window.innerWidth > 160;
      const heightThreshold = window.outerHeight - window.innerHeight > 160;
      if (widthThreshold || heightThreshold) {
        alreadyFired = true;
        onDevToolsDetected();
      }
    }, 2000);
  }

  // Cleanup function
  return () => {
    for (const { target, event, fn } of handlers) {
      target.removeEventListener(event, fn, { capture: true });
    }
    handlers.length = 0;
    document.body.style.userSelect = prevUserSelect;
    (document.body.style as unknown as Record<string, string>)["webkitUserSelect"] =
      prevWebkitUserSelect ?? "";
    if (devToolsTimer) clearInterval(devToolsTimer);
  };
}
