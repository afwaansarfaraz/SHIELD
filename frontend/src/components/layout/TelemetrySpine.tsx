import { motion, useScroll, useSpring } from 'framer-motion';

import type { NavTabId } from '../../data/shieldData';

interface SpineNode {
  id: NavTabId;
  code: string;
  label: string;
}

const SPINE_NODES: SpineNode[] = [
  { id: 'overview', code: '00', label: 'Overview' },
  { id: 'simulator', code: '01', label: 'Simulator' },
  { id: 'benchmarks', code: '02', label: 'Benchmarks' },
  { id: 'audit', code: '03', label: 'Audit Logs' },
  { id: 'policy', code: '04', label: 'Policy' },
];

interface TelemetrySpineProps {
  activeTab: NavTabId;
  onSelectSection: (tab: NavTabId) => void;
}

/**
 * Whisper-thin fixed right-edge vertical progress spine (xl+ desktop only).
 * Shows nodes 00–04 connected by a live glowing crimson scroll-progress line.
 */
export function TelemetrySpine({ activeTab, onSelectSection }: TelemetrySpineProps) {
  const { scrollYProgress } = useScroll();
  const smoothScale = useSpring(scrollYProgress, { stiffness: 180, damping: 28, restDelta: 0.001 });

  return (
    <aside
      aria-label="Section progress navigation"
      className="pointer-events-none fixed right-5 top-1/2 z-40 hidden -translate-y-1/2 flex-col items-center xl:flex"
    >
      <div className="relative flex flex-col items-center gap-7 py-2">
        {/* Background track */}
        <div
          aria-hidden="true"
          className="absolute bottom-3 top-3 w-px bg-white/[0.12]"
        />
        {/* Live glowing crimson progress line */}
        <motion.div
          aria-hidden="true"
          style={{ scaleY: smoothScale, transformOrigin: 'top' }}
          className="absolute bottom-3 top-3 w-[1.5px] bg-gradient-to-b from-crimson/60 via-crimson to-[#FECACA] shadow-[0_0_10px_rgba(239,68,68,0.8)]"
        />

        {SPINE_NODES.map((node) => {
          const active = activeTab === node.id;
          return (
            <button
              key={node.id}
              type="button"
              data-magnetic
              onClick={() => onSelectSection(node.id)}
              aria-label={`Jump to ${node.label}`}
              aria-current={active ? 'location' : undefined}
              className="group pointer-events-auto relative flex items-center justify-center focus:outline-none focus-visible:ring-1 focus-visible:ring-crimson/70"
            >
              {/* Hover Tooltip */}
              <span className="pointer-events-none absolute right-7 whitespace-nowrap rounded-md border border-hairline bg-[#0B0F19]/95 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-primary opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                <span className="text-crimson">{node.code}</span> · {node.label}
              </span>

              {/* Node diamond */}
              <span
                className={`relative z-10 flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border rotate-45 transition-all duration-200 ${
                  active
                    ? 'scale-110 border-[#FECACA]/90 bg-crimson shadow-[0_0_12px_rgba(239,68,68,0.9)]'
                    : 'border-white/30 bg-[#0B0F19] group-hover:border-crimson/75 group-hover:bg-crimson/25'
                }`}
              />
            </button>
          );
        })}
      </div>
    </aside>
  );
}

