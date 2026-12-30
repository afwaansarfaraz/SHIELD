import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { useRef } from 'react';

interface SectionConnectorProps {
  stepNumber: string;
  label: string;
}

/**
 * Shiny scroll-driven transition conduit between adjacent single-page sections:
 * - Horizontal obsidian/crimson hairline sweep.
 * - Vertical laser conduit filling smoothly via GPU scaleY as the user scrolls in.
 * - Glowing crimson diamond node + Michroma/JetBrains Mono eyebrow with horizontal light-sweep reveal.
 */
export function SectionConnector({ stepNumber, label }: SectionConnectorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 92%', 'center 52%'],
  });
  const beamScale = useTransform(scrollYProgress, [0, 1], [0, 1]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="relative z-10 mx-auto flex w-full max-w-7xl flex-col items-center px-4 pb-3 pt-4 sm:px-6 sm:pb-4 sm:pt-6"
    >
      {/* Horizontal obsidian/crimson hairline divider */}
      <div className="h-px w-full max-w-5xl bg-gradient-to-r from-transparent via-crimson/45 to-transparent" />

      {/* Vertical laser conduit filled dynamically on scroll (GPU-only scaleY) */}
      <div className="relative h-14 w-[2px] overflow-hidden bg-white/[0.06] sm:h-16">
        <motion.div
          style={{ scaleY: reducedMotion ? 1 : beamScale, transformOrigin: 'top' }}
          className="h-full w-full bg-gradient-to-b from-crimson/40 via-crimson to-[#FECACA] shadow-[0_0_12px_rgba(239,68,68,0.85)]"
        />
      </div>

      {/* Glowing crimson diamond node pulsing once on arrival */}
      <motion.span
        initial={reducedMotion ? false : { scale: 0.7, opacity: 0.35 }}
        whileInView={reducedMotion ? undefined : { scale: [0.8, 1.3, 1], opacity: [0.5, 1, 0.9] }}
        viewport={{ once: true, amount: 0.6 }}
        transition={{ duration: 0.65, ease: 'easeOut' }}
        className="h-2.5 w-2.5 rotate-45 border border-[#FECACA]/80 bg-crimson shadow-[0_0_14px_rgba(239,68,68,0.9)]"
      />

      {/* Step eyebrow with subtle horizontal light-sweep reveal */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 8 }}
        whileInView={reducedMotion ? undefined : { opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.5 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        className="relative mt-3 inline-flex items-center gap-2 overflow-hidden rounded-lg border border-crimson/35 bg-[#0B0F19]/85 px-3 py-1"
      >
        <span className="font-mono text-[10.5px] font-medium tracking-[0.14em] text-crimson">
          {stepNumber}
        </span>
        <span className="font-mono text-[10.5px] text-white/30">//</span>
        <span className="font-logo text-[10px] tracking-[0.16em] text-primary/90 sm:text-[10.5px]">
          {label}
        </span>

        {/* One-shot horizontal light sweep across eyebrow on reveal */}
        {!reducedMotion && <motion.span
          initial={{ x: '-120%' }}
          whileInView={{ x: '220%' }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.9, ease: 'easeInOut', delay: 0.12 }}
          className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent"
        />}
      </motion.div>
    </div>
  );
}

