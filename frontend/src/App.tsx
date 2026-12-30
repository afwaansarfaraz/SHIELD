import { ArrowUp } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { HeroOverview } from './components/hero/HeroOverview';
import type { ScrollCanvasState } from './components/hero/WebMesh3D';
import { WebGLBoundary } from './components/hero/WebGLBoundary';
import { Navbar } from './components/layout/Navbar';
import { SectionConnector } from './components/layout/SectionConnector';
import { TelemetrySpine } from './components/layout/TelemetrySpine';
import { CursorTracker } from './components/ui/CursorTracker';
import type { ConnectionMode, NavTabId } from './data/shieldData';
import { useProxyHealth } from './hooks/useProxyHealth';

const loadHeroCanvas = () => import('./components/hero/HeroCanvas');
const loadSimulatorView = () =>
  import('./components/simulator/SimulatorView').then((m) => ({ default: m.SimulatorView }));
const loadBenchmarksView = () =>
  import('./components/benchmarks/BenchmarksView').then((m) => ({ default: m.BenchmarksView }));
const loadAuditLogsView = () =>
  import('./components/audit/AuditLogsView').then((m) => ({ default: m.AuditLogsView }));
const loadPolicyView = () =>
  import('./components/policy/PolicyView').then((m) => ({ default: m.PolicyView }));

const HeroCanvas = lazy(loadHeroCanvas);
const SimulatorView = lazy(loadSimulatorView);
const BenchmarksView = lazy(loadBenchmarksView);
const AuditLogsView = lazy(loadAuditLogsView);
const PolicyView = lazy(loadPolicyView);

const SECTION_META: Array<{ id: NavTabId; domId: string; index: number }> = [
  { id: 'overview', domId: 'overview', index: 0 },
  { id: 'simulator', domId: 'simulator', index: 1 },
  { id: 'benchmarks', domId: 'benchmarks', index: 2 },
  { id: 'audit', domId: 'audit-logs', index: 3 },
  { id: 'policy', domId: 'policy', index: 4 },
];

const DOM_TO_TAB: Record<string, NavTabId> = Object.fromEntries(
  SECTION_META.map((s) => [s.domId, s.id]),
) as Record<string, NavTabId>;

const TAB_TO_DOM: Record<NavTabId, string> = Object.fromEntries(
  SECTION_META.map((s) => [s.id, s.domId]),
) as Record<NavTabId, string>;

const TAB_TO_INDEX: Record<NavTabId, number> = Object.fromEntries(
  SECTION_META.map((s) => [s.id, s.index]),
) as Record<NavTabId, number>;

function SectionSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 pb-10 pt-2 sm:px-6">
      <div className="h-64 w-full animate-pulse rounded-xl border border-hairline bg-[#0B0F19]/60" />
    </div>
  );
}

/**
 * Single-Page Long-Scrollable SHIELD Console:
 * - ONE persistent fixed inset-0 WebGL Canvas (eliminates WebGLRenderer Context Lost).
 * - Scroll-linked camera drift + damped crimson section transition pulse (zero React re-renders).
 * - Scroll-spy navbar pill, shiny laser SectionConnectors, xl+ right-edge TelemetrySpine,
 *   and idle prefetching of all 4 lazy-loaded lower sections.
 */
export default function App() {
  const [activeTab, setActiveTab] = useState<NavTabId>('overview');
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('demo');
  const [isMobile, setIsMobile] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const proxyHealth = useProxyHealth();
  const pointerRef = useRef({ x: 0, y: 0 });
  const scrollStateRef = useRef<ScrollCanvasState>({
    scrollY: 0,
    progress: 0,
    heroFade: 0,
    activeIdx: 0,
    pulse: 0,
  });
  const scrimRef = useRef<HTMLDivElement>(null);
  const lastActiveRef = useRef<NavTabId>('overview');

  // Responsive & reduced-motion media listeners shared across canvas + hero + cursor.
  useEffect(() => {
    const mobileQuery = window.matchMedia('(max-width: 767px), (pointer: coarse)');
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      setIsMobile(mobileQuery.matches);
      setReducedMotion(motionQuery.matches);
    };
    sync();
    mobileQuery.addEventListener('change', sync);
    motionQuery.addEventListener('change', sync);
    return () => {
      mobileQuery.removeEventListener('change', sync);
      motionQuery.removeEventListener('change', sync);
    };
  }, []);

  // Single global pointer listener (desktop mouse or mobile touch-drag tilt).
  useEffect(() => {
    if (reducedMotion) {
      pointerRef.current = { x: 0, y: 0 };
      return;
    }

    if (isMobile) {
      let startX = 0;
      let startY = 0;
      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length === 1) {
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
        }
      };
      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length === 1) {
          pointerRef.current.x = Math.max(-0.9, Math.min(0.9, (e.touches[0].clientX - startX) / 140));
          pointerRef.current.y = Math.max(-0.6, Math.min(0.6, -(e.touches[0].clientY - startY) / 180));
        }
      };
      const onTouchEnd = () => {
        pointerRef.current.x = 0;
        pointerRef.current.y = 0;
      };
      window.addEventListener('touchstart', onTouchStart, { passive: true });
      window.addEventListener('touchmove', onTouchMove, { passive: true });
      window.addEventListener('touchend', onTouchEnd, { passive: true });
      return () => {
        window.removeEventListener('touchstart', onTouchStart);
        window.removeEventListener('touchmove', onTouchMove);
        window.removeEventListener('touchend', onTouchEnd);
      };
    }

    const onMouseMove = (event: MouseEvent) => {
      const nx = (event.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = -((event.clientY / Math.max(window.innerHeight, 1)) * 2 - 1);
      pointerRef.current.x = Math.max(-1, Math.min(1, nx));
      pointerRef.current.y = Math.max(-1, Math.min(1, ny));
    };
    const onMouseLeave = () => {
      pointerRef.current.x = 0;
      pointerRef.current.y = 0;
    };
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [isMobile, reducedMotion]);

  // Passive scroll listener mutating ref + obsidian scrim directly (zero React re-renders).
  useEffect(() => {
    const updateScroll = () => {
      const y = window.scrollY;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const progress = Math.min(1, Math.max(0, y / maxScroll));
      const heroFade = Math.min(1, Math.max(0, y / (window.innerHeight * 0.78)));

      scrollStateRef.current.scrollY = y;
      scrollStateRef.current.progress = progress;
      scrollStateRef.current.heroFade = heroFade;

      if (scrimRef.current) {
        // Light obsidian scrim (/22 max) keeps the boosted 3D spider-web alive behind lower sections.
        scrimRef.current.style.opacity = (heroFade * 0.22).toFixed(3);
      }
    };
    updateScroll();
    window.addEventListener('scroll', updateScroll, { passive: true });
    window.addEventListener('resize', updateScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateScroll);
      window.removeEventListener('resize', updateScroll);
    };
  }, []);

  // Silently prefetch lower lazy views right after Hero FCP.
  useEffect(() => {
    const prefetch = () => {
      void loadSimulatorView();
      void loadBenchmarksView();
      void loadAuditLogsView();
      void loadPolicyView();
    };
    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(prefetch, { timeout: 1200 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timerId = window.setTimeout(prefetch, 200);
    return () => window.clearTimeout(timerId);
  }, []);

  // IntersectionObserver scroll-spy tracking visibility ratios across ALL sections (not just delta entries).
  useEffect(() => {
    const sections = SECTION_META.map((s) => document.getElementById(s.domId)).filter(
      (el): el is HTMLElement => el !== null,
    );
    if (sections.length === 0) return;

    const ratioMap = new Map<string, number>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          ratioMap.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
        }

        let bestId: string | null = null;
        let bestRatio = 0;
        for (const s of SECTION_META) {
          const r = ratioMap.get(s.domId) ?? 0;
          if (r > bestRatio) {
            bestRatio = r;
            bestId = s.domId;
          }
        }
        if (!bestId) return;

        const nextTab = DOM_TO_TAB[bestId];
        if (!nextTab || nextTab === lastActiveRef.current) return;

        lastActiveRef.current = nextTab;
        scrollStateRef.current.activeIdx = TAB_TO_INDEX[nextTab];
        scrollStateRef.current.pulse = 1.0;
        setActiveTab(nextTab);

        const nextHash = nextTab === 'overview' ? '#overview' : `#${TAB_TO_DOM[nextTab]}`;
        if (window.location.hash !== nextHash) {
          window.history.replaceState(null, '', nextHash);
        }
      },
      { rootMargin: '-18% 0px -55% 0px', threshold: [0, 0.15, 0.35, 0.55, 0.75] },
    );

    sections.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const scrollToSection = useCallback((tab: NavTabId) => {
    const domId = TAB_TO_DOM[tab];
    const target = document.getElementById(domId);
    if (target) {
      target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    }
    lastActiveRef.current = tab;
    scrollStateRef.current.activeIdx = TAB_TO_INDEX[tab];
    scrollStateRef.current.pulse = 1.0;
    setActiveTab(tab);
    window.history.replaceState(null, '', `#${domId}`);
  }, [reducedMotion]);

  // Support initial URL hash deep-links (e.g. /#benchmarks, /#audit-logs, /#policy).
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '');
    const mapped = DOM_TO_TAB[hash];
    if (!mapped || mapped === 'overview') return;

    const timer = window.setTimeout(() => {
      const target = document.getElementById(hash);
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
        lastActiveRef.current = mapped;
        scrollStateRef.current.activeIdx = TAB_TO_INDEX[mapped];
        setActiveTab(mapped);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="relative min-h-screen overflow-x-clip">
      <CursorTracker />

      {/* SINGLE Persistent Full-Page 3D Spider-Web & Hero Orbit Canvas */}
      <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
        <WebGLBoundary fallback={<div className="shield-grid-bg h-full w-full opacity-40" />}>
          <Suspense fallback={<div className="shield-grid-bg h-full w-full opacity-30" />}>
            <HeroCanvas
              isMobile={isMobile}
              pointerRef={pointerRef}
              scrollStateRef={scrollStateRef}
              reducedMotion={reducedMotion}
            />
          </Suspense>
        </WebGLBoundary>

        {/* Scroll-aware ambient obsidian scrim keeping lower console cards ultra-readable */}
        <div
          ref={scrimRef}
          className="pointer-events-none absolute inset-0 bg-[#06080D]"
          style={{ opacity: 0 }}
        />
      </div>

      {/* Preserved Top Floating Glass Navbar + Scroll-Progress Hairline + Health Popover */}
      <Navbar
        activeTab={activeTab}
        onSelectTab={scrollToSection}
        connectionMode={connectionMode}
        onChangeConnectionMode={setConnectionMode}
        onLaunchConsole={() => scrollToSection('simulator')}
        proxyHealth={proxyHealth}
      />

      {/* Right-Edge Desktop Telemetry Progress Spine (xl+ only) */}
      <TelemetrySpine activeTab={activeTab} onSelectSection={scrollToSection} />

      {/* Continuous Long-Scrollable Single-Page Experience */}
      <main className="relative z-10 w-full">
        <section id="overview" aria-label="Overview" className="min-h-[100svh] w-full">
          <HeroOverview
            onNavigate={scrollToSection}
            isMobile={isMobile}
            pointerRef={pointerRef}
            reducedMotion={reducedMotion}
          />
        </section>

        <section id="simulator" aria-label="Attack Simulator" className="scroll-mt-[78px]">
          <SectionConnector stepNumber="01" label="ATTACK SIMULATOR" />
          <Suspense fallback={<SectionSkeleton />}>
            <SimulatorView
              connectionMode={connectionMode}
              onChangeConnectionMode={setConnectionMode}
            />
          </Suspense>
        </section>

        <section id="benchmarks" aria-label="Benchmark Matrix" className="scroll-mt-[78px]">
          <SectionConnector stepNumber="02" label="BENCHMARK MATRIX" />
          <Suspense fallback={<SectionSkeleton />}>
            <BenchmarksView />
          </Suspense>
        </section>

        <section id="audit-logs" aria-label="Audit Telemetry" className="scroll-mt-[78px]">
          <SectionConnector stepNumber="03" label="AUDIT TELEMETRY" />
          <Suspense fallback={<SectionSkeleton />}>
            <AuditLogsView />
          </Suspense>
        </section>

        <section id="policy" aria-label="Policy and Runtime" className="scroll-mt-[78px]">
          <SectionConnector stepNumber="04" label="POLICY & RUNTIME" />
          <Suspense fallback={<SectionSkeleton />}>
            <PolicyView />
          </Suspense>
        </section>

        {/* Minimal Closing Footer */}
        <footer className="relative z-10 mt-6 border-t border-hairline bg-[#06080D]/80 px-4 py-7 backdrop-blur-md sm:px-6">
          <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 sm:flex-row">
            <div className="flex items-center gap-2.5 text-center sm:text-left">
              <img
                src="/shield-emblem.png"
                alt=""
                width={20}
                height={20}
                aria-hidden="true"
                className="h-5 w-5 object-contain"
              />
              <div>
                <p className="font-logo text-[11px] tracking-[0.16em] text-primary">
                  SHIELD — Agent Proxy Defense
                </p>
                <p className="font-mono text-[10.5px] text-muted">
                  Verified AgentDojo v1.2.2 Banking 4×4 dev slice · Offline Demo Replay default
                </p>
              </div>
            </div>

            <button
              type="button"
              data-magnetic
              onClick={() => scrollToSection('overview')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] border border-hairline bg-[#0B0F19]/80 px-3.5 font-mono text-[11px] uppercase tracking-[0.06em] text-muted transition-colors hover:border-crimson/55 hover:text-primary"
            >
              <ArrowUp size={13} strokeWidth={1.5} aria-hidden="true" />
              <span>Back to Top</span>
            </button>
          </div>
        </footer>
      </main>
    </div>
  );
}
