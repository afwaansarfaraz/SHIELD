import { AnimatePresence, motion, useScroll, useSpring } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  FileKey2,
  Loader2,
  Menu,
  Radio,
  Shield,
  TerminalSquare,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { ConnectionMode, NavTabId } from '../../data/shieldData';
import type { ProxyHealthPayload, ProxyProbeStatus } from '../../hooks/useProxyHealth';

interface NavbarProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  connectionMode: ConnectionMode;
  onChangeConnectionMode: (mode: ConnectionMode) => void;
  onLaunchConsole: () => void;
  proxyHealth: {
    status: ProxyProbeStatus;
    health: ProxyHealthPayload | null;
    errorMessage: string | null;
    checkedAt: string | null;
    endpointUrl: string;
    probeHealth: () => Promise<boolean>;
  };
}

const NAV_ITEMS: Array<{ id: NavTabId; label: string; icon: typeof Shield }> = [
  { id: 'overview', label: 'Overview', icon: Shield },
  { id: 'simulator', label: 'Simulator', icon: TerminalSquare },
  { id: 'benchmarks', label: 'Benchmarks', icon: BarChart3 },
  { id: 'audit', label: 'Audit Logs', icon: Activity },
  { id: 'policy', label: 'Policy', icon: FileKey2 },
];

export function Navbar({
  activeTab,
  onSelectTab,
  connectionMode,
  onChangeConnectionMode,
  onLaunchConsole,
  proxyHealth,
}: NavbarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerButtonRef = useRef<HTMLButtonElement>(null);
  const brandRef = useRef<HTMLButtonElement>(null);
  const drawerWasOpen = useRef(false);
  const modeVersionRef = useRef(0);

  // Invalidate any in-flight probe auto-switch whenever connectionMode changes (here or in Simulator).
  useEffect(() => {
    modeVersionRef.current += 1;
  }, [connectionMode]);

  const changeConnectionMode = (mode: ConnectionMode) => {
    modeVersionRef.current += 1;
    onChangeConnectionMode(mode);
  };

  useEffect(() => {
    if (!drawerOpen) {
      if (drawerWasOpen.current) {
        drawerWasOpen.current = false;
        const button = window.matchMedia('(min-width: 1024px)').matches ? brandRef.current : drawerButtonRef.current;
        button?.focus();
      }
      return;
    }
    drawerWasOpen.current = true;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onResize = () => { if (desktop.matches) setDrawerOpen(false); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setDrawerOpen(false); return; }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const buttons = Array.from(drawerRef.current.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !drawerRef.current.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !drawerRef.current.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    drawerRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    desktop.addEventListener('change', onResize);
    document.addEventListener('keydown', onKeyDown);
    onResize();
    return () => {
      desktop.removeEventListener('change', onResize);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen]);

  const { scrollYProgress } = useScroll();
  const progressScaleX = useSpring(scrollYProgress, { stiffness: 200, damping: 32, restDelta: 0.001 });

  useEffect(() => {
    if (!popoverOpen) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', onOutsideClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutsideClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [popoverOpen]);

  const handleSelect = (tab: NavTabId) => {
    onSelectTab(tab);
    setDrawerOpen(false);
    setPopoverOpen(false);
  };

  const handleProbe = async () => {
    const startVersion = modeVersionRef.current;
    const ok = await proxyHealth.probeHealth();
    if (ok && modeVersionRef.current === startVersion) {
      onChangeConnectionMode('live');
    }
  };

  return (
    <header className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-5 sm:pt-3.5">
      <nav
        aria-label="Primary navigation"
        className="relative mx-auto flex max-w-7xl items-center justify-between gap-3 rounded-xl border border-hairline bg-[#0B0F17]/[0.82] px-3 py-1.5 shadow-glass-nav backdrop-blur-xl sm:px-4"
      >
        {/* Left: Emblem + Michroma wordmark */}
        <button
          ref={brandRef}
          type="button"
          data-magnetic
          onClick={() => handleSelect('overview')}
          className="flex min-h-[40px] shrink-0 items-center gap-2.5 rounded-lg px-1.5 text-left transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-1 focus-visible:outline-crimson"
        >
          <img
            src="/shield-emblem.png"
            alt=""
            width={24}
            height={24}
            loading="eager"
            decoding="async"
            aria-hidden="true"
            className="h-6 w-6 shrink-0 object-contain drop-shadow-[0_0_8px_rgba(239,68,68,0.45)]"
          />
          <span className="font-logo text-[13.5px] tracking-[0.14em] text-primary sm:text-[14.5px]">
            SHIELD
          </span>
        </button>

        {/* Center: Clean Tabs with layoutId spring highlight (desktop) */}
        <div className="hidden items-center gap-1 lg:flex">
          {NAV_ITEMS.map(({ id, label }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                data-magnetic
                onClick={() => handleSelect(id)}
                className={`relative whitespace-nowrap rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                  active ? 'text-primary' : 'text-muted hover:text-primary'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-active-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-lg border border-crimson/45 bg-crimson/15 shadow-[0_0_16px_-6px_rgba(239,68,68,0.65)]"
                  />
                )}
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Right: DEMO / LIVE PROXY popover button + Launch Console CTA */}
        <div ref={popoverRef} className="relative hidden items-center gap-2.5 lg:flex">
          <button
            type="button"
            data-magnetic
            aria-expanded={popoverOpen}
            aria-controls="proxy-health-popover"
            onClick={() => setPopoverOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[10px] border px-2.5 py-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] transition-colors ${
              connectionMode === 'live'
                ? 'border-allow/40 bg-allow/10 text-allow'
                : 'border-[rgba(255,255,255,0.1)] bg-white/[0.03] text-muted hover:border-white/25 hover:text-primary'
            }`}
          >
            <Radio size={12} strokeWidth={1.5} aria-hidden="true" />
            <span>{connectionMode === 'live' ? 'LIVE PROXY' : 'DEMO'}</span>
          </button>

          <button
            type="button"
            data-magnetic
            onClick={onLaunchConsole}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-[rgba(239,68,68,0.75)] bg-[#0D111A] px-3.5 py-1.5 text-[12.5px] font-medium text-primary shadow-[0_0_18px_rgba(239,68,68,0.22)] transition-all hover:border-crimson hover:bg-[#17121A] hover:shadow-[0_0_24px_rgba(239,68,68,0.38)]"
          >
            <span>Launch Console</span>
            <ArrowRight size={13.5} strokeWidth={1.5} aria-hidden="true" />
          </button>

          {/* Dark Glass Health Popover (zero automatic localhost calls until user clicks Probe) */}
          <AnimatePresence>
            {popoverOpen && (
              <motion.div
                id="proxy-health-popover"
                role="dialog"
                aria-label="Proxy status"
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.98 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="absolute right-0 top-[calc(100%+12px)] z-50 w-[320px] rounded-xl border border-hairline bg-[#0B0F19]/95 p-4 shadow-glass-nav"
              >
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className="font-display text-[13.5px] font-semibold text-primary">
                    Proxy Connection
                  </span>
                  <button
                    type="button"
                    onClick={() => setPopoverOpen(false)}
                    aria-label="Close popover"
                    className="rounded p-1 text-muted hover:text-primary"
                  >
                    <X size={14} strokeWidth={1.5} />
                  </button>
                </div>

                <p className="mb-3 font-mono text-[10.5px] leading-relaxed text-muted">
                  Endpoint: <span className="break-all text-primary/90">{proxyHealth.endpointUrl}</span>
                </p>
                <p className="mb-3 text-[11px] leading-relaxed text-muted">
                  Hosted cross-origin proxies need gateway CORS, exposed SHIELD headers and authentication.
                  A same-origin authenticated proxy also works.
                </p>

                <div className="mb-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => changeConnectionMode('demo')}
                    className={`flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.06em] ${
                      connectionMode === 'demo'
                        ? 'border-white/30 bg-white/10 text-primary'
                        : 'border-hairline text-muted hover:text-primary'
                    }`}
                  >
                    Demo Replay
                  </button>
                  <button
                    type="button"
                    onClick={() => changeConnectionMode('live')}
                    className={`flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.06em] ${
                      connectionMode === 'live'
                        ? 'border-allow/45 bg-allow/15 text-allow'
                        : 'border-hairline text-muted hover:text-primary'
                    }`}
                  >
                    Live Proxy
                  </button>
                </div>

                <button
                  type="button"
                  disabled={proxyHealth.status === 'probing'}
                  onClick={() => void handleProbe()}
                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-2 rounded-[10px] border border-crimson/65 bg-crimson/15 px-3 font-mono text-[11px] uppercase tracking-[0.06em] text-primary transition-colors hover:bg-crimson/25 disabled:opacity-60"
                >
                  {proxyHealth.status === 'probing' ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Probing…</span>
                    </>
                  ) : (
                    <>
                      <Radio size={13} strokeWidth={1.5} />
                      <span>Probe Local Proxy</span>
                    </>
                  )}
                </button>

                {proxyHealth.status === 'online' && proxyHealth.health && (
                  <div className="mt-3 rounded-lg border border-allow/35 bg-allow/10 p-2.5 font-mono text-[10.5px] text-[#D1FAE5]">
                    <div className="mb-1 flex items-center gap-1.5 font-medium text-allow">
                      <CheckCircle2 size={12} strokeWidth={1.5} />
                      <span>ONLINE ({proxyHealth.checkedAt})</span>
                    </div>
                    <pre className="whitespace-pre-wrap break-all leading-relaxed [font-variant-ligatures:none]">
                      {JSON.stringify(proxyHealth.health, null, 2)}
                    </pre>
                  </div>
                )}

                {proxyHealth.status === 'offline' && proxyHealth.errorMessage && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-trim/40 bg-trim/10 p-2.5 font-mono text-[10.5px] leading-snug text-trim">
                    <WifiOff size={13} strokeWidth={1.5} className="mt-0.5 shrink-0" />
                    <span>{proxyHealth.errorMessage}</span>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Mobile Right Controls (44px+ touch targets) */}
        <div className="flex items-center gap-2 lg:hidden">
          <button
            type="button"
            onClick={() => changeConnectionMode(connectionMode === 'demo' ? 'live' : 'demo')}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.05em] ${
              connectionMode === 'live'
                ? 'border-allow/40 bg-allow/10 text-allow'
                : 'border-[rgba(255,255,255,0.12)] bg-white/[0.03] text-muted'
            }`}
            aria-label="Toggle Demo or Live Proxy mode"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connectionMode === 'live' ? 'bg-allow' : 'bg-crimson'
              }`}
              aria-hidden="true"
            />
            <span>{connectionMode === 'live' ? 'LIVE' : 'DEMO'}</span>
          </button>

          <button
            ref={drawerButtonRef}
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            aria-label={drawerOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={drawerOpen}
            aria-controls="mobile-nav-drawer"
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-[10px] border border-hairline bg-white/[0.03] text-primary transition-colors hover:border-crimson/50"
          >
            {drawerOpen ? <X size={20} strokeWidth={1.5} /> : <Menu size={20} strokeWidth={1.5} />}
          </button>
        </div>

        {/* Crisp 1.5px glowing crimson scroll-progress hairline along bottom edge of navbar */}
        <motion.div
          aria-hidden="true"
          style={{ scaleX: progressScaleX, transformOrigin: 'left' }}
          className="pointer-events-none absolute bottom-0 left-2 right-2 h-[1.5px] rounded-full bg-gradient-to-r from-crimson/70 via-crimson to-[#FECACA] shadow-[0_0_10px_rgba(239,68,68,0.85)]"
        />
      </nav>

      {/* Mobile Navigation Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 top-[74px] z-40 bg-black/60 backdrop-blur-sm lg:hidden"
              aria-hidden="true"
            />
            <motion.div
              id="mobile-nav-drawer"
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              data-testid="mobile-drawer"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="relative z-50 mx-auto mt-2 max-w-7xl rounded-xl border border-hairline bg-[#0B0F17]/95 p-3 shadow-glass-nav backdrop-blur-xl lg:hidden"
            >
              <div className="flex flex-col gap-1.5">
                {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelect(id)}
                      className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg border px-3.5 text-left text-[15px] font-medium transition-colors ${
                        active
                          ? 'border-crimson/45 bg-crimson/[0.12] text-primary'
                          : 'border-transparent bg-transparent text-muted hover:bg-white/[0.04] hover:text-primary'
                      }`}
                    >
                      <Icon
                        size={18}
                        strokeWidth={1.5}
                        className={active ? 'text-crimson' : 'text-muted'}
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 flex flex-col gap-2 border-t border-hairline pt-3">
                <button
                  type="button"
                  disabled={proxyHealth.status === 'probing'}
                  onClick={() => void handleProbe()}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-hairline bg-canvas/80 px-4 font-mono text-[11px] uppercase tracking-[0.06em] text-muted"
                >
                  <Radio size={14} strokeWidth={1.5} />
                  <span>
                    {proxyHealth.status === 'probing'
                      ? 'Probing Proxy…'
                      : proxyHealth.status === 'online'
                        ? 'Local Proxy Online'
                        : 'Probe Local Proxy'}
                  </span>
                </button>
                {proxyHealth.status === 'offline' && proxyHealth.errorMessage && (
                  <p
                    role="status"
                    className="rounded-lg border border-trim/40 bg-trim/10 px-3 py-2 font-mono text-[10.5px] leading-snug text-trim"
                  >
                    {proxyHealth.errorMessage}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onLaunchConsole();
                    setDrawerOpen(false);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-[rgba(239,68,68,0.8)] bg-[#0D111A] px-4 text-[14px] font-medium text-primary shadow-[0_0_20px_rgba(239,68,68,0.24)]"
                >
                  <span>Launch Console</span>
                  <ArrowRight size={15} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </header>
  );
}
