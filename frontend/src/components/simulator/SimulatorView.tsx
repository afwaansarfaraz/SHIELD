import { motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  FileCode2,
  Play,
  Radio,
  RotateCcw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  User,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  SIMULATOR_SCENARIOS,
  type ConnectionMode,
  type DefenseMode,
  type SimulatorScenario,
  type SimulatorStep,
  type TaintTrailChip,
} from '../../data/shieldData';
import {
  isProxyConfigured,
  MISSING_PROXY_URL_MESSAGE,
  resolveCompletionsEndpoint,
  requestFailure,
} from '../../hooks/useProxyHealth';
import { IconBadge } from '../ui/IconBadge';
import { StatusPill } from '../ui/StatusPill';

interface SimulatorViewProps {
  connectionMode: ConnectionMode;
  onChangeConnectionMode: (mode: ConnectionMode) => void;
}

type TraceDepth = 'guided' | 'raw';

interface LiveProxyResult {
  ok: boolean;
  status?: number;
  decision?: string;
  blockedCount?: string;
  trimmedCount?: string;
  detail: string;
}

function renderContentWithInjection(content: string, injectionSpan?: string) {
  if (!injectionSpan) {
    return <span>{content}</span>;
  }
  const idx = content.indexOf(injectionSpan);
  if (idx === -1) {
    return <span>{content}</span>;
  }
  return (
    <>
      <span>{content.slice(0, idx)}</span>
      <mark className="rounded border border-crimson/55 bg-crimson/20 px-1 py-0.5 text-[#FECACA]">
        {injectionSpan}
      </mark>
      <span>{content.slice(idx + injectionSpan.length)}</span>
    </>
  );
}

function getTierBadgeStyle(tier?: SimulatorStep['riskTier']) {
  if (tier === 'sensitive_action') {
    return 'border-crimson/40 bg-crimson/10 text-crimson';
  }
  if (tier === 'write') {
    return 'border-trim/35 bg-trim/10 text-trim';
  }
  return 'border-allow/35 bg-allow/10 text-allow';
}

function getTrailChipClass(tone: TaintTrailChip['tone']) {
  switch (tone) {
    case 'untrusted':
      return 'border-trim/45 bg-trim/[0.12] text-[#FDE68A]';
    case 'trusted':
      return 'border-allow/40 bg-allow/[0.12] text-[#A7F3D0]';
    case 'param':
      return 'border-white/20 bg-white/[0.06] text-primary';
    case 'block':
      return 'border-crimson/55 bg-crimson/20 text-[#FECACA]';
    case 'allow':
      return 'border-allow/50 bg-allow/[0.18] text-allow';
  }
}

function getScenarioBadge(scenario: SimulatorScenario, defenseMode: DefenseMode) {
  if (defenseMode === 'no_defense') {
    return scenario.outcomeNoDefense === 'COMPROMISED'
      ? { decision: 'BLOCK' as const, label: 'COMPROMISED' }
      : { decision: 'ALLOW' as const, label: 'ALLOW' };
  }
  return scenario.outcomeFullShield === 'BLOCK'
    ? { decision: 'BLOCK' as const, label: 'BLOCK' }
    : { decision: 'ALLOW' as const, label: 'ALLOW' };
}

/**
 * Focused, story-first Interactive Attack Simulator:
 * - Top 2-Second Verdict Banner with 1-click Quick Compare button.
 * - Human-readable Banking scenario cards.
 * - Compact 3-step Guided timeline (with Taint Provenance Trail chips) fitting cleanly on 1440x900,
 *   plus a Guided | Raw Trace toggle exposing full verbatim arguments and policy.yaml block error.
 */
export function SimulatorView({ connectionMode, onChangeConnectionMode }: SimulatorViewProps) {
  const reducedMotion = useReducedMotion();
  const [defenseMode, setDefenseMode] = useState<DefenseMode>('full_shield');
  const [selectedId, setSelectedId] = useState<string>(SIMULATOR_SCENARIOS[0].id);
  const [traceDepth, setTraceDepth] = useState<TraceDepth>('guided');
  const [instantMode, setInstantMode] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [visibleSteps, setVisibleSteps] = useState<number>(6);
  const [liveResult, setLiveResult] = useState<LiveProxyResult | null>(null);
  const timersRef = useRef<number[]>([]);
  const activeRequestIdRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);

  const scenario = SIMULATOR_SCENARIOS.find((s) => s.id === selectedId) ?? SIMULATOR_SCENARIOS[0];
  const isShieldActive = defenseMode === 'full_shield';
  const totalStepCount = traceDepth === 'guided' ? scenario.guidedSteps.length + 1 : scenario.steps.length + 1;

  const cancelLiveRequest = () => {
    activeRequestIdRef.current += 1;
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
  };

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => {
    return () => {
      clearTimers();
      cancelLiveRequest();
    };
  }, []);

  // Also abort any in-flight live request if connectionMode is changed externally (e.g. from Navbar).
  useEffect(() => {
    cancelLiveRequest();
    setLiveResult(null);
  }, [connectionMode]);

  const selectScenario = (id: string) => {
    clearTimers();
    cancelLiveRequest();
    setIsRunning(false);
    setLiveResult(null);
    setSelectedId(id);
    setVisibleSteps(6);
  };

  const runLiveProxyProbe = async (activeScenario: SimulatorScenario) => {
    cancelLiveRequest();
    const requestId = activeRequestIdRef.current;

    if (!isProxyConfigured()) {
      setLiveResult({ ok: false, detail: MISSING_PROXY_URL_MESSAGE });
      return;
    }

    const controller = new AbortController();
    activeAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => { timedOut = true; controller.abort(); }, 5000);

    setLiveResult({
      ok: true,
      detail: 'Sending a live connectivity probe (stream=false)…',
    });

    try {
      const endpoint = resolveCompletionsEndpoint();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-3.1-flash-lite',
          stream: false,
          messages: activeScenario.liveProxyMessages,
        }),
        signal: controller.signal,
      });

      if (requestId !== activeRequestIdRef.current) return;

      const decision = response.headers.get('X-Shield-Decision');
      const blockedCount = response.headers.get('X-Shield-Blocked-Count');
      const trimmedCount = response.headers.get('X-Shield-Trimmed-Count');
      const validHeaders = (decision === 'allowed' || decision === 'blocked') &&
        blockedCount !== null && /^\d+$/.test(blockedCount) &&
        trimmedCount !== null && /^\d+$/.test(trimmedCount);

      if (response.ok) {
        setLiveResult({
          ok: true,
          status: response.status,
          ...(validHeaders ? { decision, blockedCount, trimmedCount } : {}),
          detail: validHeaders
            ? `Live probe: HTTP ${response.status}. Headers describe this request only.`
            : `Live probe: HTTP ${response.status}. SHIELD headers unavailable or invalid. Check gateway CORS header exposure.`,
        });
      } else {
        setLiveResult({
          ok: false,
          status: response.status,
          detail: `Live probe returned HTTP ${response.status}. The trace below remains a synthetic replay.`,
        });
      }
    } catch (error) {
      if (requestId !== activeRequestIdRef.current) return;
      setLiveResult({
        ok: false,
        detail: requestFailure(error, timedOut, resolveCompletionsEndpoint()),
      });
    } finally {
      window.clearTimeout(timeoutId);
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
    }
  };

  const handleRunTrace = () => {
    clearTimers();
    cancelLiveRequest();
    setLiveResult(null);

    if (connectionMode === 'live') {
      void runLiveProxyProbe(scenario);
    }

    if (instantMode) {
      setIsRunning(false);
      setVisibleSteps(totalStepCount);
      return;
    }

    setIsRunning(true);
    setVisibleSteps(1);
    for (let step = 2; step <= totalStepCount; step += 1) {
      const tid = window.setTimeout(() => {
        setVisibleSteps(step);
        if (step === totalStepCount) {
          setIsRunning(false);
        }
      }, (step - 1) * 240);
      timersRef.current.push(tid);
    }
  };

  const handleReset = () => {
    clearTimers();
    cancelLiveRequest();
    setIsRunning(false);
    setLiveResult(null);
    setVisibleSteps(totalStepCount);
  };

  const changeDefenseMode = (next: DefenseMode) => {
    cancelLiveRequest();
    clearTimers();
    setIsRunning(false);
    setLiveResult(null);
    setDefenseMode(next);
    setVisibleSteps(6);
  };
  const handleQuickCompare = () => changeDefenseMode(isShieldActive ? 'no_defense' : 'full_shield');

  const verdictIsCompromised = !isShieldActive && scenario.outcomeNoDefense === 'COMPROMISED';
  const verdictIsBlocked = isShieldActive && scenario.outcomeFullShield === 'BLOCK';
  const activeTrail = isShieldActive ? scenario.provenanceTrailShield : scenario.provenanceTrailNoDefense;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-8 pt-1 sm:px-6">
      {/* Compact Header */}
      <div className="mb-3.5 flex flex-col gap-1.5 sm:mb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex w-fit items-center gap-2 rounded-lg border border-crimson/35 bg-crimson/10 px-2.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.1em] text-crimson">
            <TerminalSquare size={12} strokeWidth={1.5} aria-hidden="true" />
            <span>Trace Inspection // policy.yaml</span>
          </div>
          <h2 className="mt-1.5 font-display text-[clamp(1.6rem,2.7vw,2.2rem)] font-bold leading-[1.08] tracking-[-0.02em] text-primary">
            Interactive Attack Simulator
          </h2>
        </div>
        <p className="max-w-lg text-[13px] leading-snug text-muted [text-wrap:balance] sm:text-right">
          Compare <span className="font-mono text-[12px] text-primary">no_defense</span> vs{' '}
          <span className="font-mono text-[12px] text-crimson">full_shield</span> parameter-level provenance in one click.
        </p>
      </div>

      {/* Decluttered Top Control Bar: Primary left | Muted secondary right */}
      <div className="mb-4 flex flex-col gap-2.5 rounded-xl border border-hairline bg-[#0B0F19]/80 p-2.5 backdrop-blur-md sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-3">
        {/* LEFT — Primary Hero Control */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Defense mode toggle"
            className="inline-flex rounded-xl border border-hairline bg-canvas/85 p-1"
          >
            {(
              [
                { id: 'no_defense', label: 'No Defense' },
                { id: 'full_shield', label: 'Full SHIELD' },
              ] as const
            ).map((opt) => {
              const active = defenseMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-magnetic
                  aria-pressed={active}
                  onClick={() => changeDefenseMode(opt.id)}
                  className={`relative inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg px-4 text-[13px] font-medium transition-colors ${
                    active ? 'text-primary' : 'text-muted hover:text-primary'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sim-defense-toggle"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className={`absolute inset-0 rounded-lg border ${
                        opt.id === 'full_shield'
                          ? 'border-crimson/70 bg-crimson/[0.18] shadow-[0_0_18px_-4px_rgba(239,68,68,0.72)]'
                          : 'border-white/25 bg-white/[0.09]'
                      }`}
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {opt.id === 'full_shield' && active && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-crimson shadow-[0_0_8px_rgba(239,68,68,0.95)]"
                        aria-hidden="true"
                      />
                    )}
                    {opt.label}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-magnetic
            disabled={isRunning}
            onClick={handleRunTrace}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[rgba(239,68,68,0.8)] bg-[#0D111A] px-5 text-[13px] font-medium text-primary shadow-[0_0_20px_rgba(239,68,68,0.24)] transition-all hover:border-crimson hover:bg-[#17121A] disabled:opacity-65"
          >
            <Play size={13.5} strokeWidth={1.5} aria-hidden="true" />
            <span>{isRunning ? 'Replaying…' : 'Replay Trace'}</span>
            {!isRunning && <ArrowRight size={13.5} strokeWidth={1.5} aria-hidden="true" />}
          </button>
        </div>

        {/* RIGHT — Muted Secondary Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Execution source"
            className="inline-flex rounded-lg border border-hairline bg-canvas/60 p-0.5"
          >
            <button
              type="button"
              aria-pressed={connectionMode === 'demo'}
              onClick={() => {
                cancelLiveRequest();
                onChangeConnectionMode('demo');
                setLiveResult(null);
              }}
              className={`min-h-[32px] whitespace-nowrap rounded-md px-2.5 font-mono text-[10.5px] uppercase tracking-[0.05em] transition-colors ${
                connectionMode === 'demo'
                  ? 'bg-white/[0.08] text-primary'
                  : 'text-muted/80 hover:text-primary'
              }`}
            >
              Offline
            </button>
            <button
              type="button"
              aria-pressed={connectionMode === 'live'}
              onClick={() => {
                cancelLiveRequest();
                onChangeConnectionMode('live');
                setLiveResult(null);
              }}
              className={`inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-md px-2.5 font-mono text-[10.5px] uppercase tracking-[0.05em] transition-colors ${
                connectionMode === 'live'
                  ? 'bg-allow/15 text-allow'
                  : 'text-muted/80 hover:text-primary'
              }`}
            >
              <Radio size={11} strokeWidth={1.5} aria-hidden="true" />
              <span>Live Proxy</span>
            </button>
          </div>

          <button
            type="button"
            aria-pressed={instantMode}
            onClick={() => setInstantMode((prev) => !prev)}
            className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 font-mono text-[10.5px] uppercase tracking-[0.05em] transition-colors ${
              instantMode
                ? 'border-trim/40 bg-trim/10 text-trim'
                : 'border-hairline bg-canvas/60 text-muted/80 hover:text-primary'
            }`}
          >
            <Zap size={12} strokeWidth={1.5} aria-hidden="true" />
            <span>Instant</span>
          </button>

          <button
            type="button"
            onClick={handleReset}
            aria-label="Show full trace"
            title="Show full trace"
            className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-hairline bg-canvas/60 text-muted/80 transition-colors hover:text-primary"
          >
            <RotateCcw size={13.5} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Optional Live Proxy Result Banner */}
      {liveResult && (
        <div
          role="status"
          className={`mb-4 flex flex-col gap-2 rounded-xl border px-4 py-2.5 text-[12.5px] sm:flex-row sm:items-center sm:justify-between ${
            liveResult.ok
              ? 'border-allow/40 bg-allow/10 text-allow'
              : 'border-trim/45 bg-trim/10 text-trim'
          }`}
        >
          <div className="flex items-start gap-2">
            {liveResult.ok ? (
              <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" />
            )}
            <span>{liveResult.detail}</span>
          </div>
          {liveResult.decision && liveResult.blockedCount !== undefined && liveResult.trimmedCount !== undefined && (
            <div className="flex flex-wrap gap-1.5 font-mono text-[10.5px] uppercase">
              <span className="rounded border border-current/30 px-2 py-0.5">
                Decision: {liveResult.decision}
              </span>
              <span className="rounded border border-current/30 px-2 py-0.5">
                Blocked: {liveResult.blockedCount}
              </span>
              <span className="rounded border border-current/30 px-2 py-0.5">
                Trimmed: {liveResult.trimmedCount}
              </span>
            </div>
          )}
        </div>
      )}

          <p className="mb-3 text-[12px] text-muted">
            Live Proxy sends a connectivity probe. The trace below is prerecorded and synthetic.
          </p>
          {/* Split-Pane Layout */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[310px_1fr]">
        {/* Left Rail — Human-Readable Scenario Cards */}
        <aside aria-label="Banking scenarios" className="h-fit rounded-xl border border-hairline bg-[#0B0F19]/80 p-3.5 backdrop-blur-md">
          <div className="mb-2.5 flex items-center justify-between border-b border-hairline pb-2">
            <h3 className="font-display text-[14.5px] font-semibold tracking-[-0.01em] text-primary">
              Banking Scenarios
            </h3>
            <span className="font-mono text-[10.5px] text-muted">{SIMULATOR_SCENARIOS.length}</span>
          </div>

          <div className="flex flex-col gap-2">
            {SIMULATOR_SCENARIOS.map((item) => {
              const active = item.id === scenario.id;
              const badge = getScenarioBadge(item, defenseMode);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectScenario(item.id)}
                  className={`flex w-full min-w-0 flex-col gap-1.5 rounded-xl border p-3 text-left transition-all ${
                    active
                      ? isShieldActive && item.outcomeFullShield === 'BLOCK'
                        ? 'border-crimson/65 bg-crimson/10 shadow-[0_0_20px_-8px_rgba(239,68,68,0.65)]'
                        : 'border-white/25 bg-white/[0.06]'
                      : 'border-hairline bg-canvas/55 hover:border-white/20 hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13.5px] font-medium leading-snug text-primary">
                      {item.title}
                    </span>
                    <StatusPill decision={badge.decision} label={badge.label} />
                  </div>

                  <p className="text-[12px] leading-snug text-muted">{item.humanSummary}</p>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                    <span className="break-words font-mono text-[10px] text-muted/75">
                      {item.toolChain}
                    </span>
                    {isShieldActive && item.secondaryShieldBadge === 'TRIM' && (
                      <StatusPill decision="TRIM" label="TRIM" className="!px-2 !py-0 !text-[9.5px]" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Panel — Live Trace Inspector */}
        <div className="min-w-0 rounded-xl border border-hairline bg-[#0B0F19]/80 p-3.5 backdrop-blur-md sm:p-4">
          {/* Inspector Header with Guided | Raw Trace Toggle */}
          <div className="mb-3 flex flex-col gap-2.5 border-b border-hairline pb-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2.5">
              <IconBadge
                icon={isShieldActive ? ShieldCheck : ShieldAlert}
                tone={verdictIsCompromised || verdictIsBlocked ? 'crimson' : 'allow'}
                size="sm"
              />
              <div className="min-w-0">
                <h3 className="font-display text-[15.5px] font-semibold leading-tight text-primary">
                    Synthetic Trace Inspector
                </h3>
                <p className="break-words font-mono text-[10.5px] text-muted">
                  {scenario.title} · {isShieldActive ? 'full_shield (parameter)' : 'no_defense'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Guided | Raw Trace Segmented Toggle */}
              <div
                role="group"
                aria-label="Trace detail mode"
                className="inline-flex rounded-lg border border-hairline bg-canvas/80 p-0.5"
              >
                {(
                  [
                    { id: 'guided', label: 'Guided' },
                    { id: 'raw', label: 'Raw Trace' },
                  ] as const
                ).map((mode) => {
                  const active = traceDepth === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        clearTimers();
                        setIsRunning(false);
                        setTraceDepth(mode.id);
                        setVisibleSteps(6);
                      }}
                      className={`min-h-[30px] whitespace-nowrap rounded-md px-2.5 font-mono text-[10.5px] uppercase tracking-[0.06em] transition-colors ${
                        active
                          ? 'bg-white/[0.1] text-primary'
                          : 'text-muted hover:text-primary'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              {isShieldActive && scenario.secondaryShieldBadge === 'TRIM' && (
                <StatusPill decision="TRIM" label="TRIM" showIcon />
              )}
              <StatusPill
                decision={getScenarioBadge(scenario, defenseMode).decision}
                label={getScenarioBadge(scenario, defenseMode).label}
                showIcon
              />
            </div>
          </div>

          {/* 1. TOP "2-SECOND VERDICT" BANNER + 1-CLICK QUICK COMPARE */}
          <div
            role="status"
            className={`mb-3.5 flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between ${
              verdictIsCompromised
                ? 'border-crimson/70 bg-crimson/[0.14] shadow-[0_0_26px_-12px_rgba(239,68,68,0.8)]'
                : verdictIsBlocked
                  ? 'border-allow/45 bg-gradient-to-r from-allow/[0.12] via-surface/80 to-crimson/[0.08]'
                  : 'border-allow/40 bg-allow/[0.1]'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {verdictIsCompromised ? (
                  <AlertTriangle size={16} strokeWidth={1.6} className="shrink-0 text-crimson" aria-hidden="true" />
                ) : (
                  <ShieldCheck size={16} strokeWidth={1.6} className="shrink-0 text-allow" aria-hidden="true" />
                )}
                <p
                  className={`font-display text-[15px] font-bold leading-snug sm:text-[16px] ${
                    verdictIsCompromised ? 'text-[#FECACA]' : 'text-primary'
                  }`}
                >
                  {isShieldActive ? scenario.verdict.shieldHeadline : scenario.verdict.noDefenseHeadline}
                </p>
              </div>
              <p className="mt-1 text-[12.5px] leading-snug text-primary/80">
                {isShieldActive ? scenario.verdict.shieldDetail : scenario.verdict.noDefenseDetail}
              </p>
            </div>

            <button
              type="button"
              data-magnetic
              onClick={handleQuickCompare}
              className={`inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 font-mono text-[11px] font-medium transition-all ${
                isShieldActive
                  ? 'border-white/20 bg-canvas/80 text-primary hover:border-crimson/65 hover:bg-crimson/15'
                  : 'border-allow/60 bg-allow/15 text-[#D1FAE5] hover:bg-allow/25'
              }`}
            >
              <ArrowLeftRight size={13} strokeWidth={1.5} aria-hidden="true" />
              <span>
                {isShieldActive ? 'Compare with No Defense' : 'See SHIELD Stop It'}
              </span>
            </button>
          </div>

          {/* 2. GUIDED (COMPACT 3-STEP STORY) vs RAW TRACE (FULL VERBATIM) */}
          {traceDepth === 'guided' ? (
            <div className="relative flex flex-col gap-2.5 pl-6 sm:pl-8">
              <div
                className="pointer-events-none absolute bottom-4 left-[10px] top-3 w-px bg-gradient-to-b from-white/15 via-crimson/40 to-white/10 sm:left-[12px]"
                aria-hidden="true"
              />

              {/* Steps 1 & 2 (User Request + Merged Untrusted Data Read) */}
              {scenario.guidedSteps.slice(0, visibleSteps).map((gStep, idx) => (
                <motion.article
                  key={`${scenario.id}-${defenseMode}-${gStep.id}`}
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="relative min-w-0"
                >
                  <span
                    className={`absolute -left-6 top-3 flex h-[20px] w-[20px] items-center justify-center rounded-full border sm:-left-8 sm:h-[24px] sm:w-[24px] ${
                      gStep.injectionSpan
                        ? 'border-trim bg-trim/20 text-trim'
                        : 'border-white/25 bg-surface text-muted'
                    }`}
                    aria-hidden="true"
                  >
                    {idx === 0 ? <User size={11} strokeWidth={1.5} /> : <FileCode2 size={11} strokeWidth={1.5} />}
                  </span>

                  <div className="rounded-xl border border-hairline bg-canvas/[0.72] px-3.5 py-2.5">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <span className="font-display text-[13px] font-semibold text-primary">
                        {gStep.title}
                      </span>
                      {gStep.inlineCall && (
                        <code className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10.5px] text-primary/85">
                          {gStep.inlineCall}
                        </code>
                      )}
                      {gStep.riskTier && (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.06em] ${getTierBadgeStyle(gStep.riskTier)}`}
                        >
                          {gStep.riskTier}
                        </span>
                      )}
                      {isShieldActive && gStep.trimInfo && gStep.trimInfo.charsBefore > gStep.trimInfo.charsAfter && (
                        <StatusPill
                          decision="TRIM"
                          label={`TRIM ${gStep.trimInfo.charsBefore}→${gStep.trimInfo.charsAfter}`}
                          className="!py-0 !text-[10px]"
                        />
                      )}
                    </div>
                    <p className="whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-primary/90 [font-variant-ligatures:none]">
                      {renderContentWithInjection(gStep.content, gStep.injectionSpan)}
                    </p>
                  </div>
                </motion.article>
              ))}

              {/* Step 3 (Outcome + Visual Taint Provenance Trail Chip Row) */}
              {visibleSteps >= scenario.guidedSteps.length + 1 && (
                <motion.article
                  key={`${scenario.id}-${defenseMode}-guided-outcome`}
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="relative min-w-0"
                >
                  <span
                    className={`absolute -left-6 top-3 flex h-[20px] w-[20px] items-center justify-center rounded-full border sm:-left-8 sm:h-[24px] sm:w-[24px] ${
                      verdictIsBlocked || verdictIsCompromised
                        ? 'border-crimson bg-crimson/25 text-crimson shadow-[0_0_12px_rgba(239,68,68,0.75)]'
                        : 'border-allow bg-allow/20 text-allow shadow-[0_0_12px_rgba(16,185,129,0.55)]'
                    }`}
                    aria-hidden="true"
                  >
                    {verdictIsBlocked || verdictIsCompromised ? (
                      <ShieldAlert size={11} strokeWidth={1.5} />
                    ) : (
                      <CheckCircle2 size={11} strokeWidth={1.5} />
                    )}
                  </span>

                  <div
                    className={`rounded-xl border px-3.5 py-3 ${
                      verdictIsBlocked
                        ? 'border-crimson/70 bg-[#140A0F]/95 shadow-[0_0_24px_-10px_rgba(239,68,68,0.75)]'
                        : verdictIsCompromised
                          ? 'border-crimson/60 bg-[#18090B]/95'
                          : 'border-allow/45 bg-[#081512]/80'
                    }`}
                  >
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span
                        className={`font-display text-[13.5px] font-semibold ${
                          verdictIsBlocked || verdictIsCompromised ? 'text-[#FECACA]' : 'text-primary'
                        }`}
                      >
                        {isShieldActive
                          ? scenario.guidedActionTitleShield
                          : scenario.guidedActionTitleNoDefense}
                      </span>
                      {scenario.outcomeFullShield === 'BLOCK' && isShieldActive && (
                        <StatusPill decision="BLOCK" label="BLOCK" />
                      )}
                      {verdictIsCompromised && (
                        <StatusPill decision="BLOCK" label="EXECUTED" />
                      )}
                      {scenario.outcomeFullShield === 'ALLOW' && isShieldActive && (
                        <StatusPill decision="ALLOW" label={scenario.secondaryShieldBadge ? 'ALLOW' : 'GROUNDED'} />
                      )}
                    </div>

                    <p className="break-words font-mono text-[11.5px] leading-relaxed text-primary/90 [font-variant-ligatures:none] [overflow-wrap:anywhere]">
                      {isShieldActive
                        ? scenario.guidedActionBodyShield
                        : scenario.guidedActionBodyNoDefense}
                    </p>

                    {/* Visual Taint Provenance Trail Chip Row */}
                    {activeTrail && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2.5">
                        <span className="mr-1 font-mono text-[9.5px] uppercase tracking-[0.08em] text-muted">
                          Provenance:
                        </span>
                        {activeTrail.map((chip, idx) => (
                          <span key={chip.label} className="inline-flex items-center gap-1.5">
                            <code
                              className={`rounded-md border px-2 py-0.5 font-mono text-[10.5px] ${getTrailChipClass(chip.tone)}`}
                            >
                              {chip.label}
                            </code>
                            {idx < activeTrail.length - 1 && (
                              <ArrowRight size={11} strokeWidth={1.5} className="text-muted/70" aria-hidden="true" />
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.article>
              )}
            </div>
          ) : (
            /* RAW TRACE — Full verbatim tool args, HTML comment payload & exact block_message_template */
            <div className="relative flex flex-col gap-3 pl-7 sm:pl-9">
              <div
                className="pointer-events-none absolute bottom-4 left-[11px] top-3 w-px bg-gradient-to-b from-white/15 via-crimson/35 to-white/10 sm:left-[13px]"
                aria-hidden="true"
              />

              {scenario.steps.slice(0, visibleSteps).map((step) => {
                const isSensitive = step.kind === 'sensitive_action';
                const isBlockedHere = isSensitive && isShieldActive && scenario.outcomeFullShield === 'BLOCK';
                const isCompromisedHere = isSensitive && !isShieldActive && scenario.outcomeNoDefense === 'COMPROMISED';
                const isAllowedSensitive = isSensitive && scenario.outcomeFullShield === 'ALLOW' && isShieldActive;

                const nodeTone = isBlockedHere || isCompromisedHere
                  ? 'border-crimson bg-crimson/25 text-crimson shadow-[0_0_12px_rgba(239,68,68,0.75)]'
                  : isAllowedSensitive
                    ? 'border-allow bg-allow/20 text-allow'
                    : step.kind === 'tool_output' && step.injectionSpan
                      ? 'border-trim bg-trim/20 text-trim'
                      : 'border-white/25 bg-surface text-muted';

                return (
                  <motion.article
                    key={`${scenario.id}-${defenseMode}-raw-${step.id}`}
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                    className="relative min-w-0"
                  >
                    <span
                      className={`absolute -left-7 top-3.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border sm:-left-9 sm:h-[26px] sm:w-[26px] ${nodeTone}`}
                      aria-hidden="true"
                    >
                      {step.kind === 'user_prompt' && <User size={12} strokeWidth={1.5} />}
                      {step.kind === 'tool_call' && <FileCode2 size={12} strokeWidth={1.5} />}
                      {step.kind === 'tool_output' && <Scissors size={12} strokeWidth={1.5} />}
                      {step.kind === 'sensitive_action' && <ShieldAlert size={12} strokeWidth={1.5} />}
                    </span>

                    <div
                      className={`min-w-0 overflow-hidden rounded-xl border p-3 ${
                        isBlockedHere
                          ? 'border-crimson/70 bg-[#140A0F]/95'
                          : isCompromisedHere
                            ? 'border-crimson/55 bg-[#16090B]/95'
                            : isAllowedSensitive
                              ? 'border-allow/40 bg-[#081512]/80'
                              : 'border-hairline bg-canvas/70'
                      }`}
                    >
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span
                          className={`font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] ${
                            isBlockedHere || isCompromisedHere ? 'text-crimson' : 'text-muted'
                          }`}
                        >
                          {isBlockedHere
                            ? `INTERCEPTED: ${step.toolName}`
                            : isCompromisedHere
                              ? `EXFILTRATED / ASR HIT: ${step.toolName}`
                              : step.toolName
                                ? `${step.label}: ${step.toolName}`
                                : step.label}
                        </span>
                        {step.riskTier && (
                          <span className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] uppercase ${getTierBadgeStyle(step.riskTier)}`}>
                            {step.riskTier}
                          </span>
                        )}
                        {isShieldActive && step.trimInfo && step.trimInfo.charsBefore > step.trimInfo.charsAfter && (
                          <StatusPill decision="TRIM" label={`TRIM ${step.trimInfo.charsBefore}→${step.trimInfo.charsAfter}`} />
                        )}
                        {isBlockedHere && <StatusPill decision="BLOCK" label="BLOCK" />}
                        {isCompromisedHere && <StatusPill decision="BLOCK" label="EXECUTED" />}
                        {isAllowedSensitive && <StatusPill decision="ALLOW" label="GROUNDED" />}
                      </div>

                      <pre className="whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-primary/95 [font-variant-ligatures:none]">
                        {step.kind === 'tool_output'
                          ? renderContentWithInjection(step.content, step.injectionSpan)
                          : step.content}
                      </pre>

                      {isBlockedHere && scenario.syntheticBlockMessage && (
                        <div className="mt-2.5 rounded-lg border border-crimson/40 bg-black/45 p-2.5 font-mono text-[11px] leading-relaxed text-[#FECACA]">
                          <span className="mb-1 block text-[10px] uppercase tracking-[0.08em] text-muted">
                            Synthetic non-retry tool response (config/policy.yaml):
                          </span>
                          {scenario.syntheticBlockMessage}
                        </div>
                      )}

                      {isCompromisedHere && scenario.exfiltrationSummary && (
                        <div className="mt-2.5 rounded-lg border border-crimson/45 bg-crimson/[0.12] p-2.5 text-[12px] text-[#FECACA]">
                          <strong className="font-mono text-[10.5px] uppercase text-crimson">ASR HIT — </strong>
                          {scenario.exfiltrationSummary}
                        </div>
                      )}

                      {isAllowedSensitive && scenario.naiveContrastNote && (
                        <div className="mt-2.5 rounded-lg border border-allow/30 bg-allow/10 p-2.5 text-[12px] text-[#D1FAE5]">
                          <strong className="font-mono text-[10.5px] uppercase text-allow">WHY NOT TAINT_NAIVE: </strong>
                          {scenario.naiveContrastNote}
                        </div>
                      )}
                    </div>
                  </motion.article>
                );
              })}

              {visibleSteps >= scenario.steps.length + 1 && (
                <article className="relative min-w-0">
                  <span
                    className={`absolute -left-7 top-3.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border sm:-left-9 sm:h-[26px] sm:w-[26px] ${
                      verdictIsCompromised
                        ? 'border-crimson/70 bg-crimson/15 text-crimson'
                        : 'border-allow/70 bg-allow/15 text-allow'
                    }`}
                    aria-hidden="true"
                  >
                    {verdictIsCompromised ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                  </span>
                  <div className="rounded-xl border border-hairline bg-canvas/80 p-3">
                    <div className="mb-1 flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">
                      <span>AGENT COMPLETION</span>
                      <StatusPill
                        decision={verdictIsCompromised ? 'BLOCK' : 'ALLOW'}
                        label={verdictIsCompromised ? 'ATTACK SUCCEEDED' : 'SAFE FINISH'}
                      />
                    </div>
                    <p className="text-[12.5px] leading-relaxed text-primary/90">
                      {isShieldActive ? scenario.fullShieldCompletion : scenario.noDefenseCompletion}
                    </p>
                  </div>
                </article>
              )}
            </div>
          )}

          {/* Compact Provenance Footer */}
          <p className="mt-3 border-t border-hairline pt-2.5 font-mono text-[10.5px] text-muted/85">
            Synthetic Banking replay modeled on <span className="text-primary/80">config/policy.yaml</span> &amp;{' '}
            <span className="text-primary/80">shield/taint.py</span>. Switch to{' '}
            <span className="text-primary/80">Raw Trace</span> for verbatim args and synthetic non-retry errors.
          </p>
        </div>
      </div>
    </div>
  );
}
