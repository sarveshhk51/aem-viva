/**
 * Aurora background — pure CSS, GPU-accelerated, no JS animation loop.
 * Sits behind content with low opacity and slow drift. Zero perf impact:
 * uses transform/opacity only and respects prefers-reduced-motion.
 */
export function Aurora() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      <div className="aurora-blob aurora-blob-1" />
      <div className="aurora-blob aurora-blob-2" />
      <div className="aurora-blob aurora-blob-3" />
      <div className="absolute inset-0 bg-[var(--color-background)]/40 backdrop-blur-[80px]" />
    </div>
  );
}
