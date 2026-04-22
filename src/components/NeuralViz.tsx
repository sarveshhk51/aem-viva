import { motion } from "framer-motion";
import { useMemo } from "react";

/**
 * Animated neural network visualization for the hero.
 * Lightweight SVG with floating nodes + animated connections.
 */
export function NeuralViz() {
  const nodes = useMemo(
    () => [
      { x: 80, y: 120, r: 6, layer: 0 },
      { x: 80, y: 220, r: 6, layer: 0 },
      { x: 80, y: 320, r: 6, layer: 0 },
      { x: 240, y: 80, r: 7, layer: 1 },
      { x: 240, y: 180, r: 7, layer: 1 },
      { x: 240, y: 280, r: 7, layer: 1 },
      { x: 240, y: 380, r: 7, layer: 1 },
      { x: 400, y: 140, r: 7, layer: 2 },
      { x: 400, y: 240, r: 7, layer: 2 },
      { x: 400, y: 340, r: 7, layer: 2 },
      { x: 560, y: 220, r: 9, layer: 3 },
    ],
    []
  );

  const edges = useMemo(() => {
    const out: { x1: number; y1: number; x2: number; y2: number; key: string }[] = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        if (nodes[j].layer - nodes[i].layer === 1) {
          out.push({
            x1: nodes[i].x,
            y1: nodes[i].y,
            x2: nodes[j].x,
            y2: nodes[j].y,
            key: `${i}-${j}`,
          });
        }
      }
    }
    return out;
  }, [nodes]);

  return (
    <div className="relative w-full aspect-[4/3] max-w-2xl mx-auto">
      <div className="absolute inset-0 bg-mesh rounded-[2rem] opacity-70" />
      <svg
        viewBox="0 0 640 480"
        className="relative w-full h-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="edge" x1="0" x2="1">
            <stop offset="0%" stopColor="oklch(0.55 0.22 262)" stopOpacity="0.1" />
            <stop offset="50%" stopColor="oklch(0.55 0.22 262)" stopOpacity="0.6" />
            <stop offset="100%" stopColor="oklch(0.55 0.22 262)" stopOpacity="0.1" />
          </linearGradient>
          <radialGradient id="node">
            <stop offset="0%" stopColor="oklch(0.7 0.2 262)" />
            <stop offset="100%" stopColor="oklch(0.5 0.22 270)" />
          </radialGradient>
        </defs>

        {edges.map((e, i) => (
          <motion.line
            key={e.key}
            x1={e.x1}
            y1={e.y1}
            x2={e.x2}
            y2={e.y2}
            stroke="url(#edge)"
            strokeWidth="1.2"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 1.2, delay: i * 0.04, ease: "easeOut" }}
          />
        ))}

        {nodes.map((n, i) => (
          <g key={i}>
            <motion.circle
              cx={n.x}
              cy={n.y}
              r={n.r + 8}
              fill="oklch(0.55 0.22 262)"
              opacity="0.15"
              animate={{ scale: [1, 1.4, 1], opacity: [0.2, 0, 0.2] }}
              transition={{
                duration: 2.4,
                repeat: Infinity,
                delay: i * 0.2,
                ease: "easeInOut",
              }}
              style={{ transformOrigin: `${n.x}px ${n.y}px` }}
            />
            <motion.circle
              cx={n.x}
              cy={n.y}
              r={n.r}
              fill="url(#node)"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.5, delay: 0.2 + i * 0.06 }}
              style={{ transformOrigin: `${n.x}px ${n.y}px` }}
            />
          </g>
        ))}
      </svg>

      {/* Floating chips */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8 }}
        className="absolute top-6 left-6 glass-strong rounded-xl px-3 py-2 text-xs font-medium shadow-soft"
      >
        <span className="text-muted-foreground">Parsing:</span>{" "}
        <span className="text-foreground">Lecture-04.pdf</span>
      </motion.div>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1 }}
        className="absolute bottom-8 right-6 glass-strong rounded-xl px-3 py-2 text-xs font-medium shadow-soft flex items-center gap-2"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-success animate-pulse" />
        <span>50 questions generated</span>
      </motion.div>
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.2 }}
        className="absolute top-1/2 right-2 glass-strong rounded-xl px-3 py-2 text-xs font-medium shadow-soft"
      >
        <span className="text-gradient font-semibold">AI</span> · Difficulty: Medium
      </motion.div>
    </div>
  );
}
