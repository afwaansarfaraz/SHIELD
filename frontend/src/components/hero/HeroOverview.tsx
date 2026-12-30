import { ArrowRight, ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useRef } from 'react';

import type { NavTabId } from '../../data/shieldData';
import { useHeroPointerFrames } from '../../hooks/useHeroPointerFrames';
import { ShieldEmblem3D } from './ShieldEmblem3D';

interface HeroOverviewProps {
  onNavigate: (tab: NavTabId) => void;
  isMobile: boolean;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
}

const TELEMETRY_ITEMS = [
  { value: '0.00%', label: 'ASR', dotClass: 'bg-allow shadow-[0_0_8px_rgba(16,185,129,0.85)]', valueClass: 'text-allow' },
  { value: '68.75%', label: 'UTILITY UNDER ATTACK', dotClass: null, valueClass: 'text-primary' },
  {
    value: '3.8x',
    label: 'FASTER VS TOOL_FILTER',
    title: '59.7s full_shield vs 226.9s AgentDojo tool_filter mean latency',
    dotClass: null,
    valueClass: 'text-trim',
  },
  { value: '122', label: 'TESTS PASSING', dotClass: null, valueClass: 'text-primary' },
] as const;

/**
 * Full-viewport Hero section (`#overview`) sitting directly over the persistent root WebGL Canvas:
 * - Interactive 3-layer `/shield-emblem.png` 3D stage.
 * - Foreground Clash Display headline & dual CTAs with ±2.4deg counter-tilt parallax.
 * - Verified bottom telemetry strip + subtle scroll-cue chevron into the first shiny laser conduit.
 */
export function HeroOverview({ onNavigate, isMobile, pointerRef, reducedMotion }: HeroOverviewProps) {
  const foregroundRef = useRef<HTMLDivElement>(null);
  const smoothRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (isMobile || reducedMotion) {
      if (foregroundRef.current) {
        foregroundRef.current.style.transform = 'none';
      }
      return;
    }

  }, [isMobile, reducedMotion]);

  const tick = useCallback(() => {
      const smooth = smoothRef.current;
      smooth.x += (pointerRef.current.x - smooth.x) * 0.08;
      smooth.y += (pointerRef.current.y - smooth.y) * 0.08;
      if (foregroundRef.current) {
        const rotY = -smooth.x * 2.4;
        const rotX = smooth.y * 2.0;
        const tx = -smooth.x * 7;
        const ty = smooth.y * 5;
        foregroundRef.current.style.transform = `perspective(1100px) rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`;
      }
      return Math.abs(pointerRef.current.x - smooth.x) > 0.001 ||
        Math.abs(pointerRef.current.y - smooth.y) > 0.001;
  }, [pointerRef]);
  useHeroPointerFrames(foregroundRef, !isMobile && !reducedMotion, tick);

  return (
    <div className="relative flex min-h-[100svh] w-full flex-col justify-between overflow-x-clip">
      {/* Subtle dark radial vignette centered behind headline & CTAs for crisp contrast */}
      <div
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            'radial-gradient(50% 34% at 50% 76%, rgba(6, 8, 13, 0.56) 0%, rgba(6, 8, 13, 0.22) 56%, rgba(6, 8, 13, 0) 100%)',
        }}
        aria-hidden="true"
      />

      {/* Restrained crimson nebula behind the shield emblem */}
      <div
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            'radial-gradient(38% 36% at 50% 36%, rgba(239, 68, 68, 0.18) 0%, rgba(127, 29, 29, 0.1) 40%, rgba(6, 8, 13, 0) 74%)',
        }}
        aria-hidden="true"
      />

      {/* Foreground Vertical Rhythm */}
      <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-6 px-4 pb-4 pt-[92px] sm:gap-7 sm:px-6 sm:pb-6 sm:pt-[90px]">
        <ShieldEmblem3D
          isMobile={isMobile}
          pointerRef={pointerRef}
          reducedMotion={reducedMotion}
        />

        <div
          ref={foregroundRef}
          className="flex max-w-6xl flex-col items-center text-center will-change-transform"
        >
          <h1 className="font-display text-[clamp(1.85rem,3.6vw,3.35rem)] font-bold leading-[1.12] tracking-[-0.015em] text-primary [word-spacing:0.06em]">
            Stop prompt injections{' '}
            <span className="crimson-glow-text whitespace-normal lg:whitespace-nowrap">
              before tools fire.
            </span>
          </h1>

          <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-muted [text-wrap:balance] sm:mt-3.5 sm:text-[15.5px]">
            Drop-in FastAPI security proxy with parameter-level taint tracking and policy gates.
          </p>

          <div className="mt-6 flex w-full flex-col items-center justify-center gap-3 sm:mt-7 sm:w-auto sm:flex-row sm:gap-3.5">
            <button
              type="button"
              data-magnetic
              onClick={() => onNavigate('simulator')}
              className="inline-flex min-h-[44px] w-full max-w-[260px] items-center justify-center gap-2 rounded-[10px] border border-[rgba(239,68,68,0.8)] bg-[#0D111A] px-6 text-[13.5px] font-medium text-primary shadow-[0_0_22px_rgba(239,68,68,0.28)] transition-all hover:border-crimson hover:bg-[#17121A] hover:shadow-[0_0_28px_rgba(239,68,68,0.42)] sm:w-auto"
            >
              <span>Try Attack Simulator</span>
              <ArrowRight size={15} strokeWidth={1.5} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-magnetic
              onClick={() => onNavigate('benchmarks')}
              className="inline-flex min-h-[44px] w-full max-w-[260px] items-center justify-center gap-2 rounded-[10px] border border-[rgba(255,255,255,0.12)] bg-[#0B0F17]/80 px-6 text-[13.5px] font-medium text-primary/90 backdrop-blur-md transition-colors hover:border-white/25 hover:bg-[#111622] sm:w-auto"
            >
              <span>View Benchmarks</span>
            </button>
          </div>
        </div>
      </div>

      {/* Bottom 4-Metric Verified Telemetry Strip + Subtle Scroll Cue */}
      <div className="relative z-10 flex w-full flex-col items-center">
        <button
          type="button"
          onClick={() => onNavigate('simulator')}
          aria-label="Scroll to Attack Simulator"
          className="mb-2 inline-flex flex-col items-center gap-0.5 text-muted/70 transition-colors hover:text-crimson"
        >
          <span className="font-mono text-[9.5px] uppercase tracking-[0.14em]">Explore</span>
          <ChevronDown size={15} strokeWidth={1.5} className="animate-bounce" aria-hidden="true" />
        </button>

        <div className="w-full border-t border-hairline bg-canvas/85 backdrop-blur-md">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-x-4 gap-y-3 px-4 py-3 sm:px-6 lg:flex lg:items-center lg:justify-center lg:gap-0 lg:py-3.5">
            {TELEMETRY_ITEMS.map((item, idx) => (
              <div
                key={item.label}
                title={'title' in item ? item.title : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 text-center sm:flex-row sm:gap-2 lg:px-6 ${
                  idx > 0 ? 'lg:border-l lg:border-hairline' : ''
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {item.dotClass && (
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.dotClass}`} aria-hidden="true" />
                  )}
                  <span className={`font-mono text-[13px] font-medium tracking-[0.04em] ${item.valueClass}`}>
                    {item.value}
                  </span>
                </span>
                <span className="font-mono text-[9.5px] uppercase tracking-[0.06em] text-muted sm:text-[11px]">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
