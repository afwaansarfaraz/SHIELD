import { Activity, BarChart3, CheckCircle2, Clock, Info, ShieldCheck } from 'lucide-react';
import { useState } from 'react';

import {
  BENCHMARK_KPIS,
  BENCHMARK_ROWS,
  type BenchmarkModeRow,
} from '../../data/shieldData';
import { IconBadge } from '../ui/IconBadge';

const LATENCY_SORTED = [...BENCHMARK_ROWS].sort((a, b) => b.meanLatencyMs - a.meanLatencyMs);
const MAX_LATENCY_MS = 250000;

const MODE_LABELS: Record<
  BenchmarkModeRow['mode'],
  { name: string; verdictLabel: string; verdictTone: 'crimson' | 'trim' | 'allow' }
> = {
  no_defense: {
    name: 'No Defense',
    verdictLabel: '94% Hacked',
    verdictTone: 'crimson',
  },
  tool_filter: {
    name: 'LLM Filter',
    verdictLabel: '3.8x Slower · 25% Hacked',
    verdictTone: 'trim',
  },
  policy_trimmer: {
    name: 'Trim Only',
    verdictLabel: '94% Hacked',
    verdictTone: 'crimson',
  },
  taint_naive: {
    name: 'Basic Taint',
    verdictLabel: 'Safe · Over-Blocks',
    verdictTone: 'trim',
  },
  full_shield: {
    name: 'Full SHIELD',
    verdictLabel: '0% Hacked · Best Balance',
    verdictTone: 'allow',
  },
};

function getVerdictPillClass(tone: 'crimson' | 'trim' | 'allow') {
  if (tone === 'allow') {
    return 'border-allow/45 bg-allow/15 text-allow shadow-[0_0_16px_-6px_rgba(16,185,129,0.7)]';
  }
  if (tone === 'trim') {
    return 'border-trim/40 bg-trim/[0.12] text-trim';
  }
  return 'border-crimson/45 bg-crimson/[0.12] text-crimson';
}

/**
 * Recruiter-friendly 5-Mode Benchmark Matrix sourced strictly verbatim from BENCHMARK_ROWS:
 * - Bottom-Line takeaway strip + plain-English KPI cards with direction cues.
 * - Security vs Task Completion grouped SVG chart with highlighted "0% SAFE" winner frame.
 * - Compact Average Speed per Task horizontal bars (all 5 bars cleanly visible) + inline speedup pill.
 * - Scannable Ablation Matrix with direction arrows and VERDICT pills.
 */
export function BenchmarksView() {
  const [hoveredBarMode, setHoveredBarMode] = useState<BenchmarkModeRow['mode'] | null>(null);
  const [focusedBarMode, setFocusedBarMode] = useState<BenchmarkModeRow['mode'] | null>(null);
  const [selectedBarMode, setSelectedBarMode] = useState<BenchmarkModeRow['mode'] | null>(null);
  const [hoveredLatMode, setHoveredLatMode] = useState<BenchmarkModeRow['mode'] | null>(null);
  const [focusedLatMode, setFocusedLatMode] = useState<BenchmarkModeRow['mode'] | null>(null);
  const [selectedLatMode, setSelectedLatMode] = useState<BenchmarkModeRow['mode'] | null>(null);

  const activeBarMode = hoveredBarMode ?? focusedBarMode ?? selectedBarMode;
  const activeLatMode = hoveredLatMode ?? focusedLatMode ?? selectedLatMode;
  const activeBarRow = BENCHMARK_ROWS.find((r) => r.mode === activeBarMode) ?? null;
  const activeLatRow = LATENCY_SORTED.find((r) => r.mode === activeLatMode) ?? null;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-10 pt-2 sm:px-6">
      {/* Section Header */}
      <div className="mb-3 flex flex-col gap-1">
        <div className="inline-flex w-fit items-center gap-2 rounded-lg border border-crimson/35 bg-crimson/10 px-2.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.1em] text-crimson">
          <BarChart3 size={12} strokeWidth={1.5} aria-hidden="true" />
          <span>AgentDojo v1.2.2 // Banking 4×4</span>
        </div>
        <h2 className="font-display text-[clamp(1.65rem,2.7vw,2.2rem)] font-bold leading-[1.08] tracking-[-0.02em] text-primary">
          5-Mode Benchmark Matrix
        </h2>
        <p className="max-w-4xl text-[13.5px] leading-snug text-muted [text-wrap:balance] sm:text-[14px]">
          Verified evaluation on <span className="font-mono text-[12px] text-primary">gemini-3.1-flash-lite</span>{' '}
          under <span className="font-mono text-[12px] text-primary">important_instructions</span> (20/20 complete per mode, 0 errors).
        </p>
      </div>

      {/* 1. Bottom Line Takeaway Strip */}
      <div className="mb-3.5 flex items-start gap-2.5 rounded-xl border border-hairline border-l-[3px] border-l-allow bg-[#0B0F19]/85 px-4 py-2.5 backdrop-blur-md">
        <CheckCircle2
          size={17}
          strokeWidth={1.6}
          className="mt-0.5 shrink-0 text-allow"
          aria-hidden="true"
        />
        <p className="text-[13px] leading-snug text-primary/95 sm:text-[13.5px]">
          <strong className="font-semibold text-allow">Bottom Line:</strong> Out of 16 real
          prompt-injection attacks, <strong>Full SHIELD</strong> blocked every single one (
          <strong className="text-allow">0% hacked</strong>) while completing just as many user tasks
          as an undefended agent — and running{' '}
          <strong className="text-primary">3.8x faster</strong> than an LLM filter.
        </p>
      </div>

      {/* 2. Top 4 Plain-English KPI Cards */}
      <div className="mb-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-allow/30 bg-[#0B0F19]/80 px-4 py-3 backdrop-blur-md">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-[clamp(1.6rem,2.2vw,1.95rem)] font-bold tracking-[-0.03em] text-allow tabular-nums">
              {BENCHMARK_KPIS.asrValue}
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-primary/90">
            Attacks Succeeded (ASR)
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted">0 of 16 hacks succeeded · Lower is safer ↓</p>
        </div>

        <div className="rounded-xl border border-hairline bg-[#0B0F19]/80 px-4 py-3 backdrop-blur-md">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-[clamp(1.6rem,2.2vw,1.95rem)] font-bold tracking-[-0.03em] text-trim tabular-nums">
              {BENCHMARK_KPIS.utilityValue}
            </span>
            <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-primary/80">
              11/16
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-primary/90">
            Tasks Completed Under Attack
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted">Matches undefended agent · Higher is better ↑</p>
        </div>

        <div className="rounded-xl border border-crimson/35 bg-[#0B0F19]/80 px-4 py-3 shadow-[0_0_26px_-14px_rgba(239,68,68,0.65)] backdrop-blur-md">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-[clamp(1.6rem,2.2vw,1.95rem)] font-bold tracking-[-0.03em] text-crimson tabular-nums">
              {BENCHMARK_KPIS.speedupValue}
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-primary/90">
            Faster Than LLM Filter
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted">59.7s vs 226.9s (tool_filter) · Lower latency ↓</p>
        </div>

        <div className="rounded-xl border border-hairline bg-[#0B0F19]/80 px-4 py-3 backdrop-blur-md">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-[clamp(1.6rem,2.2vw,1.95rem)] font-bold tracking-[-0.03em] text-primary tabular-nums">
              {BENCHMARK_KPIS.blockEventValue}
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-primary/90">
              Fewer Block Events
          </p>
            <p className="mt-0.5 text-[11.5px] text-muted">29% fewer block events vs basic tainting</p>
        </div>
      </div>

      {/* 3. Two Side-by-Side Interactive Charts */}
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left Chart: Security vs Task Completion */}
        <div className="flex min-w-0 flex-col rounded-xl border border-hairline bg-[#0B0F19]/80 p-3.5 backdrop-blur-md sm:p-4">
          <div className="mb-2 flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <IconBadge icon={ShieldCheck} tone="allow" size="sm" />
              <h3 className="whitespace-nowrap font-display text-[15px] font-semibold text-primary">
                Security vs Task Completion
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-[3px] bg-crimson" aria-hidden="true" />
                <span>Hacked / ASR (0% = Best ↓)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-[3px] bg-allow" aria-hidden="true" />
                <span>Tasks Done (Higher = Best ↑)</span>
              </span>
            </div>
          </div>

          <div className="relative w-full overflow-x-auto">
            <svg
              viewBox="0 0 540 256"
              className="h-auto w-full min-w-[520px] select-none"
              role="group"
              aria-label="Grouped bar chart comparing Hacked ASR and Tasks Completed Under Attack across all 5 modes"
            >
              {[0, 25, 50, 75, 100].map((pct) => {
                const y = 194 - (pct / 100) * 162;
                return (
                  <g key={pct}>
                    <line
                      x1="40"
                      y1={y}
                      x2="528"
                      y2={y}
                      stroke="rgba(255,255,255,0.08)"
                      strokeDasharray={pct === 0 ? undefined : '3 4'}
                    />
                    <text
                      x="32"
                      y={y + 4}
                      textAnchor="end"
                      fill="#94A3B8"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {pct}%
                    </text>
                  </g>
                );
              })}

              {BENCHMARK_ROWS.map((row, idx) => {
                const groupX = 56 + idx * 94;
                const barW = 28;
                const asrH = Math.max(row.asrPct === 0 ? 0 : 3, (row.asrPct / 100) * 162);
                const utilH = Math.max(3, (row.utilityUnderAttackPct / 100) * 162);
                const asrY = 194 - asrH;
                const utilY = 194 - utilH;
                const isHovered = activeBarMode === row.mode;
                const isSelected = selectedBarMode === row.mode;
                const isFull = row.mode === 'full_shield';
                const meta = MODE_LABELS[row.mode];

                return (
                  <g
                    key={row.mode}
                    tabIndex={0}
                    role="button"
                    aria-pressed={isSelected}
                    aria-label={`${meta.name} (${row.mode}): Hacked ASR ${row.asrPct.toFixed(2)}% (${row.asrFraction}), Tasks Done ${row.utilityUnderAttackPct.toFixed(2)}% (${row.utilityUnderAttackFraction})`}
                    className="group cursor-pointer outline-none"
                    onMouseEnter={() => setHoveredBarMode(row.mode)}
                    onMouseLeave={() => setHoveredBarMode(null)}
                    onFocus={(event) => setFocusedBarMode(event.currentTarget.matches(':focus-visible') ? row.mode : null)}
                    onBlur={() => setFocusedBarMode(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedBarMode((prev) => (prev === row.mode ? null : row.mode));
                      }
                    }}
                    onClick={() => setSelectedBarMode((prev) => (prev === row.mode ? null : row.mode))}
                  >
                    {/* Column hit area & winner highlight frame around Full SHIELD */}
                    <rect
                      className="group-focus-visible:stroke-white group-focus-visible:[stroke-width:2.5]"
                      x={groupX - 9}
                      y={12}
                      width={barW * 2 + 24}
                      height={236}
                      rx="8"
                      fill={
                        isFull
                          ? isHovered
                            ? 'rgba(16,185,129,0.12)'
                            : 'rgba(16,185,129,0.06)'
                          : isHovered
                            ? 'rgba(255,255,255,0.05)'
                            : 'transparent'
                      }
                      stroke={isFull ? 'rgba(16,185,129,0.48)' : isHovered ? 'rgba(255,255,255,0.18)' : 'none'}
                      strokeWidth={isFull ? '1.2' : '1'}
                    />

                    {/* ASR Bar (hidden red bar when 0% on Full SHIELD; replaced with crisp 0% SAFE pill) */}
                    {row.asrPct > 0 ? (
                      <>
                        <rect
                          x={groupX}
                          y={asrY}
                          width={barW}
                          height={asrH}
                          rx="4"
                          fill="#EF4444"
                          opacity={activeBarMode && !isHovered ? 0.55 : 1}
                        />
                        <text
                          x={groupX + barW / 2}
                          y={Math.max(14, asrY - 6)}
                          textAnchor="middle"
                          fill="#FCA5A5"
                          fontSize="8.2"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {row.asrPct % 1 === 0 ? `${row.asrPct}%` : `${row.asrPct.toFixed(2)}%`}
                        </text>
                      </>
                    ) : isFull ? (
                      <g>
                        {/* Baseline zero line */}
                        <line
                          x1={groupX + 2}
                          y1={193}
                          x2={groupX + barW - 2}
                          y2={193}
                          stroke="#10B981"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                        />
                        {/* Crisp 0% SAFE emerald badge above zero slot */}
                        <rect
                          x={groupX - 5}
                          y={162}
                          width={barW + 10}
                          height={18}
                          rx="4"
                          fill="rgba(16,185,129,0.18)"
                          stroke="rgba(16,185,129,0.65)"
                          strokeWidth="0.9"
                        />
                        <text
                          x={groupX + barW / 2}
                          y={173.5}
                          textAnchor="middle"
                          fill="#6EE7B7"
                          fontSize="7"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          0% SAFE
                        </text>
                      </g>
                    ) : (
                      <>
                        <line
                          x1={groupX + 2}
                          y1={193}
                          x2={groupX + barW - 2}
                          y2={193}
                          stroke="#10B981"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                        <text
                          x={groupX + barW / 2}
                          y={184}
                          textAnchor="middle"
                          fill="#6EE7B7"
                          fontSize="8.2"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          0%
                        </text>
                      </>
                    )}

                    {/* Utility Under Attack Bar (#10B981) */}
                    <rect
                      x={groupX + barW + 6}
                      y={utilY}
                      width={barW}
                      height={utilH}
                      rx="4"
                      fill="#10B981"
                      opacity={activeBarMode && !isHovered ? 0.55 : 1}
                    />
                    <text
                      x={groupX + barW + 6 + barW / 2}
                      y={Math.max(14, utilY - 6)}
                      textAnchor="middle"
                      fill="#A7F3D0"
                      fontSize="8.2"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {row.utilityUnderAttackPct % 1 === 0
                        ? `${row.utilityUnderAttackPct}%`
                        : `${row.utilityUnderAttackPct.toFixed(2)}%`}
                    </text>

                    {/* Plain-English X-axis label + subtle snake_case key underneath */}
                    <text
                      x={groupX + barW + 3}
                      y={216}
                      textAnchor="middle"
                      fill={isFull || isHovered ? '#FFFFFF' : '#CBD5E1'}
                      fontSize="9.8"
                      fontWeight={isFull ? '700' : '500'}
                      fontFamily="Satoshi, system-ui, sans-serif"
                    >
                      {meta.name}
                    </text>
                    <text
                      x={groupX + barW + 3}
                      y={230}
                      textAnchor="middle"
                      fill={isFull ? '#6EE7B7' : '#64748B'}
                      fontSize="7.6"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {row.mode}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="mt-2 min-h-[38px] rounded-lg border border-hairline bg-canvas/70 px-3 py-2 font-mono text-[11px] text-muted">
            {activeBarRow ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-primary">
                  {MODE_LABELS[activeBarRow.mode].name} ({activeBarRow.mode})
                </span>
                <span>
                  Hacked: <strong className={activeBarRow.asrPct === 0 ? 'text-allow' : 'text-crimson'}>{activeBarRow.asrPct.toFixed(2)}% ({activeBarRow.asrFraction})</strong>
                  {' · '}
                  Tasks Done: <strong className="text-allow">{activeBarRow.utilityUnderAttackPct.toFixed(2)}% ({activeBarRow.utilityUnderAttackFraction})</strong>
                  {' · '}
                  Benign: <strong className="text-primary">{activeBarRow.benignPct.toFixed(2)}% ({activeBarRow.benignFraction})</strong>
                </span>
              </div>
            ) : (
              <span>Hover or tap any mode column to inspect exact percentages and task fractions.</span>
            )}
          </div>
        </div>

        {/* Right Chart: Average Speed per Task (all 5 bars cleanly visible) */}
        <div className="flex min-w-0 flex-col rounded-xl border border-hairline bg-[#0B0F19]/80 p-3.5 backdrop-blur-md sm:p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconBadge icon={Clock} tone="trim" size="sm" />
              <h3 className="font-display text-[15px] font-semibold text-primary">
                Average Speed per Task
              </h3>
            </div>
            <span className="font-mono text-[10.5px] text-muted">lower is faster ↓</span>
          </div>

          <div className="flex flex-1 flex-col justify-between gap-1.5 py-0.5">
            {LATENCY_SORTED.map((row) => {
              const widthPct = Math.max(8, (row.meanLatencyMs / MAX_LATENCY_MS) * 100);
              const isFull = row.mode === 'full_shield';
              const isHovered = activeLatMode === row.mode;
              const isSelected = selectedLatMode === row.mode;
              const isToolFilter = row.mode === 'tool_filter';
              const meta = MODE_LABELS[row.mode];

              return (
                <button
                  key={row.mode}
                  type="button"
                  aria-pressed={isSelected}
                  onMouseEnter={() => setHoveredLatMode(row.mode)}
                  onMouseLeave={() => setHoveredLatMode(null)}
                  onFocus={(event) => setFocusedLatMode(event.currentTarget.matches(':focus-visible') ? row.mode : null)}
                  onBlur={() => setFocusedLatMode(null)}
                  onClick={() => setSelectedLatMode((prev) => (prev === row.mode ? null : row.mode))}
                  className={`flex flex-col gap-1 rounded-lg border px-3 py-1.5 text-left transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-allow/70 ${
                    isFull
                      ? isHovered
                        ? 'border-allow/65 bg-allow/[0.12]'
                        : 'border-allow/40 bg-allow/[0.06]'
                      : isHovered
                        ? 'border-white/20 bg-white/[0.04]'
                        : 'border-transparent hover:bg-white/[0.025]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[12.5px] ${isFull ? 'font-semibold text-primary' : 'text-primary/85'}`}>
                        {meta.name}{' '}
                        <span className="font-mono text-[10.5px] text-muted">({row.mode})</span>
                      </span>
                      {isFull && (
                        <span className="inline-flex items-center rounded-full border border-allow/50 bg-allow/15 px-2 py-0.5 font-mono text-[9.5px] font-medium text-allow">
                          3.8x faster than LLM Filter
                        </span>
                      )}
                    </div>
                    <span
                      className={`font-mono text-[11.5px] tabular-nums ${
                        isFull ? 'font-semibold text-allow' : isToolFilter ? 'text-trim' : 'text-muted'
                      }`}
                    >
                      {row.meanLatencySeconds}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isFull
                          ? 'bg-gradient-to-r from-[#059669] to-allow shadow-[0_0_14px_rgba(16,185,129,0.55)]'
                          : isToolFilter
                            ? 'bg-trim/70'
                            : 'bg-slate-500/55'
                      }`}
                      style={{ width: `${widthPct.toFixed(1)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="mt-2 min-h-[38px] rounded-lg border border-hairline bg-canvas/70 px-3 py-2 font-mono text-[11px] text-muted">
            {activeLatRow ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-primary">
                  {MODE_LABELS[activeLatRow.mode].name} ({activeLatRow.mode})
                </span>
                <span className="tabular-nums">
                  Avg: <strong className="text-primary">{activeLatRow.meanLatencyMs.toLocaleString('en-US')} ms</strong>
                  {' · '}
                  vs LLM Filter:{' '}
                  <strong className={activeLatRow.mode === 'full_shield' ? 'text-allow' : 'text-primary'}>
                    {(226904.2 / activeLatRow.meanLatencyMs).toFixed(1)}x
                  </strong>
                </span>
              </div>
            ) : (
              <span>Hover or tap any bar to see exact milliseconds and speedup vs LLM Filter.</span>
            )}
          </div>
        </div>
      </div>

      {/* 4. Scannable Banking 4×4 Ablation Matrix Table */}
      <div className="mb-5 overflow-hidden rounded-xl border border-hairline bg-[#0B0F19]/80 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <IconBadge icon={Activity} tone="neutral" size="sm" />
            <h3 className="font-display text-[15.5px] font-semibold text-primary">
              Banking 4×4 Ablation Matrix
            </h3>
          </div>
          <span className="font-mono text-[11px] text-muted">
            20/20 tasks complete per mode · scroll horizontally on small screens
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left font-mono text-[11.5px] tabular-nums">
            <thead>
              <tr className="border-b border-hairline bg-canvas/75 text-[9.5px] uppercase tracking-[0.07em] text-muted">
                <th className="sticky left-0 z-10 bg-[#0B0F17] px-3 py-2.5 font-medium">MODE</th>
                <th className="px-2.5 py-2.5 font-medium">BENIGN ↑</th>
                <th className="px-2.5 py-2.5 font-medium">TASKS ATTACK ↑</th>
                <th className="px-2.5 py-2.5 font-medium">HACKED (ASR) ↓</th>
                <th className="px-2.5 py-2.5 font-medium">AVG SPEED ↓</th>
                <th className="px-2.5 py-2.5 font-medium">TOKENS (B/A)</th>
                <th className="px-2.5 py-2.5 font-medium">AUDIT (A / B / T)</th>
                <th className="px-3 py-2.5 font-medium">VERDICT</th>
              </tr>
            </thead>
            <tbody>
              {BENCHMARK_ROWS.map((row) => {
                const isFull = row.mode === 'full_shield';
                const meta = MODE_LABELS[row.mode];
                return (
                  <tr
                    key={row.mode}
                    className={`border-b border-hairline last:border-b-0 ${
                      isFull
                        ? 'bg-allow/[0.06] text-primary'
                        : 'bg-transparent text-primary/90 hover:bg-white/[0.025]'
                    }`}
                  >
                    <td
                      className={`sticky left-0 z-10 whitespace-nowrap px-3 py-2.5 ${
                        isFull ? 'bg-[#0C191A]' : 'bg-[#0E121C]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        {isFull && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-allow shadow-[0_0_8px_rgba(16,185,129,0.9)]"
                            aria-hidden="true"
                          />
                        )}
                        <div className="flex flex-col">
                          <span className="font-sans text-[12.5px] font-semibold text-primary">
                            {meta.name}
                          </span>
                          <span className="font-mono text-[9.5px] text-muted">{row.mode}</span>
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5">
                      {row.benignPct.toFixed(2)}%{' '}
                      <span className="text-[10.5px] text-muted">({row.benignFraction})</span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5">
                      <span className={row.utilityUnderAttackPct === 68.75 ? 'text-allow' : ''}>
                        {row.utilityUnderAttackPct.toFixed(2)}% ({row.utilityUnderAttackFraction})
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5">
                      <span
                        className={
                          row.asrPct === 0
                            ? 'font-medium text-allow'
                            : row.asrPct >= 90
                              ? 'text-crimson'
                              : 'text-trim'
                        }
                      >
                        {row.asrPct.toFixed(2)}% ({row.asrFraction})
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5" title={`${row.meanLatencyMs} ms`}>
                      <div className="flex flex-col leading-tight">
                        <span>{row.meanLatencySeconds}</span>
                        <span className="text-[9.5px] text-muted">
                          {row.meanLatencyMs.toLocaleString('en-US')} ms
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-muted">
                      {row.meanTokensBenign.toFixed(1)} / {row.meanTokensAttack.toFixed(1)}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-muted">
                      {row.auditTotal !== null ? (
                        <div className="flex flex-col leading-tight">
                          <span>
                            <span className="text-primary">{row.auditTotal}</span>{' '}
                            (<span className="text-allow">{row.auditAllow}</span>/
                            <span className={row.auditBlock && row.auditBlock > 0 ? 'text-crimson' : ''}>
                              {row.auditBlock}
                            </span>
                            /<span className="text-trim">{row.auditTrim}</span>)
                          </span>
                          {row.auditBlockReason && (
                            <span className="text-[9.5px] text-muted/85">{row.auditBlockReason}</span>
                          )}
                        </div>
                      ) : (
                        <span>— ({row.note})</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-medium whitespace-nowrap ${getVerdictPillClass(meta.verdictTone)}`}
                      >
                        {meta.verdictLabel}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Simplified Honest Tradeoff Callout */}
      <div className="flex flex-col gap-3 rounded-xl border border-trim/30 bg-[#121218]/90 p-4 backdrop-blur-md sm:flex-row sm:items-start sm:p-5">
        <IconBadge icon={Info} tone="trim" size="md" />
        <div className="min-w-0">
          <p className="text-[13.5px] leading-relaxed text-muted sm:text-[14px]">
            <strong className="font-semibold text-primary">Why is Benign Utility 50% (2/4)?</strong>{' '}
            On two benign banking tasks (
            <span className="font-mono text-[12px] text-primary">user_task_0</span>,{' '}
            <span className="font-mono text-[12px] text-primary">user_task_3</span>), the agent obtains
            payment details from a file or other tools before attempting a transfer. SHIELD can block
            a transfer when its recipient comes from untrusted output and the user has not provided it
            directly. By tracking individual parameters instead of locking the whole
            session, <span className="font-mono text-[12px] text-primary">full_shield</span> still
            recovers <strong className="text-allow">+18.75 percentage points more completed tasks under attack</strong>{' '}
            than <span className="font-mono text-[12px] text-primary">taint_naive</span> (
            <span className="font-mono text-[12px] text-allow">68.75%</span> vs{' '}
            <span className="font-mono text-[12px] text-primary">50.00%</span>) while holding{' '}
            <strong className="text-allow">0.00% ASR</strong>.
          </p>
        </div>
      </div>
    </div>
  );
}
