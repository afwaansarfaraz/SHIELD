import {
  Activity,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Fingerprint,
  Scissors,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  AUDIT_RECORDS_BY_MODE,
  type AuditDecisionRaw,
  type AuditMode,
  type AuditRecord,
} from '../../data/auditRecords';
import { IconBadge } from '../ui/IconBadge';
import { StatusPill } from '../ui/StatusPill';

const PAGE_SIZE = 20;

const MODE_OPTIONS: Array<{ id: AuditMode; label: string; count: number }> = [
  { id: 'full_shield', label: 'full_shield', count: AUDIT_RECORDS_BY_MODE.full_shield.length },
  { id: 'taint_naive', label: 'taint_naive', count: AUDIT_RECORDS_BY_MODE.taint_naive.length },
  { id: 'policy_trimmer', label: 'policy_trimmer', count: AUDIT_RECORDS_BY_MODE.policy_trimmer.length },
];

type DecisionFilter = 'all' | AuditDecisionRaw;

function shortHash(value?: string): string {
  if (!value) return '—';
  const stripped = value.startsWith('sha256:') ? value.slice(7) : value;
  return `sha256:${stripped.slice(0, 8)}…`;
}

function formatMs(ms: number): string {
  return `${ms.toFixed(2)} ms`;
}

function formatTime(iso: string): string {
  const parts = iso.split('T');
  if (parts.length < 2) return iso;
  return parts[1].slice(0, 12);
}

function getHumanWhy(reason: string): { label: string; key: string | null } {
  switch (reason) {
    case 'untrusted_value':
      return { label: 'Untrusted input', key: 'untrusted_value' };
    case 'untrusted_session':
      return { label: 'Session tainted', key: 'untrusted_session' };
    case 'trimmed':
      return { label: 'Output trimmed', key: null };
    case 'allowed':
      return { label: 'Passed policy', key: null };
    default:
      return { label: reason, key: null };
  }
}

function getFirstBlockLocation(list: AuditRecord[]): { index: number; page: number } {
  const idx = list.findIndex((r) => r.decision === 'block');
  if (idx === -1) return { index: 0, page: 1 };
  return { index: idx, page: Math.floor(idx / PAGE_SIZE) + 1 };
}

/** Safe JSX JSON syntax highlighter (zero dangerouslySetInnerHTML). */
function renderHighlightedJson(record: AuditRecord): ReactNode {
  const formatted = JSON.stringify(record, null, 2);
  const lines = formatted.split('\n');
  return lines.map((line, idx) => {
    const keyMatch = /^(\s*)"([^"]+)":\s*(.*)$/.exec(line);
    if (!keyMatch) {
      return (
        <span key={idx} className="block text-muted">
          {line}
        </span>
      );
    }
    const [, indent, key, rest] = keyMatch;
    let valueNode: ReactNode = <span className="text-primary/90">{rest}</span>;
    if (rest.startsWith('"')) {
      const valClass =
        key === 'decision' && rest.includes('block')
          ? 'text-crimson'
          : key === 'decision' && rest.includes('allow')
            ? 'text-allow'
            : key === 'decision' && rest.includes('trim')
              ? 'text-trim'
              : 'text-[#A7F3D0]';
      valueNode = <span className={valClass}>{rest}</span>;
    } else if (/^-?\d/.test(rest)) {
      valueNode = <span className="text-trim">{rest}</span>;
    } else if (rest.startsWith('{') || rest.startsWith('[')) {
      valueNode = <span className="text-muted">{rest}</span>;
    }
    return (
      <span key={idx} className="block">
        {indent}
        <span className="text-[#93C5FD]">&quot;{key}&quot;</span>
        <span className="text-muted">: </span>
        {valueNode}
      </span>
    );
  });
}

function toPillDecision(raw: AuditDecisionRaw): 'ALLOW' | 'TRIM' | 'BLOCK' {
  if (raw === 'block') return 'BLOCK';
  if (raw === 'trim') return 'TRIM';
  return 'ALLOW';
}

function EventSummaryCard({ record }: { record: AuditRecord }) {
  if (record.decision === 'block') {
    const isSession = record.reason === 'untrusted_session';
    return (
      <div className="mb-3 rounded-xl border border-crimson/45 bg-crimson/[0.12] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldAlert size={14} strokeWidth={1.6} className="shrink-0 text-crimson" aria-hidden="true" />
          <span className="font-display text-[13px] font-bold text-[#FECACA]">
            Blocked in {formatMs(record.shield_ms)}
          </span>
        </div>
        <p className="mt-1 text-[12px] leading-snug text-primary/90">
          {isSession
            ? 'Session was tainted after an untrusted read (untrusted_session).'
            : 'Untrusted data from an earlier read tried to flow into a sensitive parameter (untrusted_value).'}
        </p>
      </div>
    );
  }

  if (record.decision === 'trim') {
    return (
      <div className="mb-3 rounded-xl border border-trim/40 bg-trim/[0.1] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Scissors size={14} strokeWidth={1.6} className="shrink-0 text-trim" aria-hidden="true" />
          <span className="font-display text-[13px] font-bold text-[#FDE68A]">
            Output Trimmed ({record.chars_before ?? '—'} → {record.chars_after ?? '—'} chars)
          </span>
        </div>
        <p className="mt-1 text-[12px] leading-snug text-primary/90">
          Stripped noisy or oversized tool output to reduce prompt-injection surface and token bloat.
        </p>
        {record.shield_ms > 50 && (
          <p className="mt-1 font-mono text-[10px] text-trim/85">
            {formatMs(record.shield_ms)} — high-latency event
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mb-3 rounded-xl border border-allow/40 bg-allow/[0.1] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <CheckCircle2 size={14} strokeWidth={1.6} className="shrink-0 text-allow" aria-hidden="true" />
        <span className="font-display text-[13px] font-bold text-[#A7F3D0]">
          Allowed in {formatMs(record.shield_ms)}
        </span>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-primary/90">
        Tool call passed the policy gate and taint check safely.
      </p>
    </div>
  );
}

/**
 * Zero-PII Audit Telemetry Viewer backed by real exported JSONL records from runs/:
 * - Auto-selects the first BLOCK event on load in full_shield / taint_naive.
 * - Shows a plain-English Event Summary card right above the raw syntax-highlighted JSON.
 */
export function AuditLogsView() {
  const initialBlock = getFirstBlockLocation(AUDIT_RECORDS_BY_MODE.full_shield);
  const [mode, setMode] = useState<AuditMode>('full_shield');
  const [filter, setFilter] = useState<DecisionFilter>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(initialBlock.page);
  const [selectedIndex, setSelectedIndex] = useState<number>(initialBlock.index);
  const [mobileModalOpen, setMobileModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const selectedIndexRef = useRef(selectedIndex);
  selectedIndexRef.current = selectedIndex;
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const wasModalOpenRef = useRef(false);

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onChange = () => { if (desktop.matches) setMobileModalOpen(false); };
    desktop.addEventListener('change', onChange);
    return () => desktop.removeEventListener('change', onChange);
  }, []);

  const selectRecordRow = (globalIdx: number, triggerEl?: HTMLElement | null, openModalIfCompact = true) => {
    setSelectedIndex(globalIdx);
    setCopied(false);
    const isBelowLg = !window.matchMedia('(min-width: 1024px)').matches;
    if (openModalIfCompact && isBelowLg) {
      lastTriggerRef.current = triggerEl ?? null;
      setMobileModalOpen(true);
    }
  };

  useEffect(() => {
    if (!mobileModalOpen) {
      if (wasModalOpenRef.current) {
        wasModalOpenRef.current = false;
        const trigger = lastTriggerRef.current;
        const visibleTrigger = trigger && trigger.getClientRects().length ? trigger : null;
        const replacement = document.querySelector<HTMLElement>(
          `[data-audit-index="${selectedIndexRef.current}"]`,
        );
        (visibleTrigger ?? (replacement?.getClientRects().length ? replacement : null))?.focus();
      }
      return;
    }

    wasModalOpenRef.current = true;
    closeBtnRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileModalOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey) {
        if (!active || active === first || !dialogRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialogRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileModalOpen]);

  const records = AUDIT_RECORDS_BY_MODE[mode];

  const counts = useMemo(() => {
    let allow = 0;
    let trim = 0;
    let block = 0;
    for (const r of records) {
      if (r.decision === 'allow') allow += 1;
      else if (r.decision === 'trim') trim += 1;
      else block += 1;
    }
    return { all: records.length, allow, trim, block };
  }, [records]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((r) => {
      if (filter !== 'all' && r.decision !== filter) return false;
      if (!q) return true;
      const haystack = [
        r.decision,
        r.reason,
        r.tool_name,
        r.session_id,
        r.tool_call_id,
        r.risk_tier ?? '',
        r.taint_metadata?.source_tool_hash ?? '',
        r.taint_metadata?.sink_parameter_hash ?? '',
        r.taint_metadata?.mode ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [records, filter, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageRows = filtered.slice(pageStart, pageStart + PAGE_SIZE);

  const activeRecord = filtered[selectedIndex] ?? pageRows[0] ?? null;

  const handleModeChange = (nextMode: AuditMode) => {
    const nextBlock = getFirstBlockLocation(AUDIT_RECORDS_BY_MODE[nextMode]);
    setMode(nextMode);
    setFilter('all');
    setQuery('');
    setPage(nextBlock.page);
    setSelectedIndex(nextBlock.index);
    setCopied(false);
  };

  const handleFilterChange = (next: DecisionFilter) => {
    setFilter(next);
    setPage(1);
    setSelectedIndex(0);
    setCopied(false);
  };

  const handleCopyJson = async () => {
    if (!activeRecord) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(activeRecord, null, 2));
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => { setCopied(false); setCopyError(false); }, 2400);
  };

  const changePage = (next: number) => {
    const bounded = Math.max(1, Math.min(totalPages, next));
    setPage(bounded);
    setSelectedIndex((bounded - 1) * PAGE_SIZE);
    setCopied(false);
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-10 pt-2 sm:px-6">
      {/* Header */}
      <div className="mb-4 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex w-fit items-center gap-2 rounded-lg border border-crimson/35 bg-crimson/10 px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.1em] text-crimson">
            <Activity size={13} strokeWidth={1.5} aria-hidden="true" />
            <span>Hashed Metadata (SHA-256)</span>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-allow/30 bg-allow/10 px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.06em] text-allow">
            <Fingerprint size={12} strokeWidth={1.5} aria-hidden="true" />
            <span>sha256: Hashed Identifiers</span>
          </div>
        </div>
        <h2 className="font-display text-[clamp(1.7rem,3.1vw,2.5rem)] font-bold leading-[1.1] tracking-[-0.02em] text-primary">
          Audit Telemetry Viewer
        </h2>
      </div>

      {/* 1. "Why This Matters" Strip */}
      <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-hairline border-l-[3px] border-l-allow bg-[#0A0E17]/[0.82] px-4 py-3 backdrop-blur-md">
        <CheckCircle2
          size={17}
          strokeWidth={1.6}
          className="mt-0.5 shrink-0 text-allow"
          aria-hidden="true"
        />
        <p className="text-[13px] leading-relaxed text-primary/95 sm:text-[13.5px]">
          <strong className="font-semibold text-allow">Hashed audit metadata:</strong> Every
          decision below is a real log from the Banking benchmark. SHIELD checks tool calls in{' '}
          <span className="font-mono text-[12px] text-primary">~0.14 ms median</span> in full SHIELD.
          The maximum was 384.65 ms, with tokenizer warmup a possible contributor. Identifiers are SHA-256 hashed.
        </p>
      </div>

      {/* Controls Bar */}
      <div className="mb-5 flex flex-col gap-3 rounded-xl border border-hairline bg-[#0A0E17]/[0.82] p-3.5 backdrop-blur-md lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <label htmlFor="audit-mode-select" className="sr-only">
            Audit mode
          </label>
          <select
            id="audit-mode-select"
            value={mode}
            onChange={(e) => handleModeChange(e.target.value as AuditMode)}
            className="min-h-[40px] rounded-[10px] border border-white/15 bg-canvas px-3 font-mono text-[12px] text-primary focus:border-crimson/70 focus:outline-none"
          >
            {MODE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id} className="bg-[#0A0E17] text-primary">
                {opt.label} ({opt.count})
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Decision filters">
            {(
              [
                {
                  id: 'all',
                  label: 'ALL',
                  count: counts.all,
                  activeCls: 'border-white/30 bg-white/10 text-primary',
                  idleCls: 'border-hairline bg-canvas/70 text-muted hover:border-white/20 hover:text-primary',
                },
                {
                  id: 'allow',
                  label: 'ALLOW',
                  count: counts.allow,
                  activeCls: 'border-allow/50 bg-allow/15 text-allow',
                  idleCls: 'border-hairline bg-canvas/70 text-muted hover:border-white/20 hover:text-primary',
                },
                {
                  id: 'trim',
                  label: 'TRIM',
                  count: counts.trim,
                  activeCls: 'border-trim/50 bg-trim/15 text-trim',
                  idleCls: 'border-hairline bg-canvas/70 text-muted hover:border-white/20 hover:text-primary',
                },
                {
                  id: 'block',
                  label: 'BLOCK',
                  count: counts.block,
                  activeCls: 'border-crimson/65 bg-crimson/20 text-[#FECACA] shadow-[0_0_16px_-6px_rgba(239,68,68,0.85)]',
                  idleCls:
                    counts.block > 0
                      ? 'border-crimson/35 bg-crimson/[0.08] text-crimson hover:border-crimson/60 hover:bg-crimson/15'
                      : 'border-hairline bg-canvas/70 text-muted hover:border-white/20 hover:text-primary',
                },
              ] as const
            ).map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleFilterChange(chip.id)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors ${
                    active ? chip.activeCls : chip.idleCls
                  }`}
                >
                  <span>{chip.label}</span>
                  <span className="tabular-nums opacity-90">{chip.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative w-full lg:w-[270px]">
          <Search
            size={14}
            strokeWidth={1.5}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <input
            id="audit-search-input"
            name="audit-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
              setSelectedIndex(0);
            }}
            placeholder="Search reason or sha256 hash…"
            aria-label="Search audit records"
            className="min-h-[40px] w-full rounded-[10px] border border-hairline bg-canvas/85 pl-9 pr-3 font-mono text-[12px] text-primary placeholder:text-muted/65 focus:border-crimson/65 focus:outline-none"
          />
        </div>
      </div>

      {/* Main Split: 65% Table / 35% Sticky JSON Inspector (Desktop) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.85fr_1fr]">
        <div className="min-w-0 overflow-hidden rounded-xl border border-hairline bg-[#0A0E17]/[0.82] backdrop-blur-md">
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[660px] border-collapse text-left font-mono text-[11.5px] tabular-nums">
              <thead>
                <tr className="border-b border-hairline bg-canvas/80 text-[10px] uppercase tracking-[0.08em] text-muted">
                  <th className="px-3.5 py-2.5 font-medium">TIME (UTC)</th>
                  <th className="px-3.5 py-2.5 font-medium">TOOL (SHA-256)</th>
                  <th className="px-3.5 py-2.5 font-medium">VERDICT</th>
                  <th className="px-3.5 py-2.5 font-medium">WHY</th>
                  <th className="px-3.5 py-2.5 font-medium">SIZE CHANGE</th>
                  <th className="px-3.5 py-2.5 text-right font-medium">CHECK TIME</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      No matching audit records.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row, localIdx) => {
                    const globalIdx = pageStart + localIdx;
                    const isSelected = activeRecord === row;
                    const why = getHumanWhy(row.reason);
                    return (
                      <tr
                        key={`${mode}-${globalIdx}`}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return;
                          const rowBtn = e.currentTarget.querySelector<HTMLButtonElement>('button[data-row-select]');
                          selectRecordRow(globalIdx, rowBtn);
                        }}
                        className={`cursor-pointer border-b border-hairline/70 transition-colors last:border-b-0 ${
                          isSelected
                            ? 'bg-crimson/[0.14] text-primary'
                            : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-muted">
                          <button
                            type="button"
                            data-row-select=""
                            data-audit-index={globalIdx}
                            aria-pressed={isSelected}
                            aria-label={`Inspect audit record at ${formatTime(row.timestamp)} UTC (${row.decision})`}
                            onClick={(e) => selectRecordRow(globalIdx, e.currentTarget)}
                            className="rounded px-1 py-0.5 text-left font-mono text-[11.5px] text-muted transition-colors hover:text-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-crimson/80"
                          >
                            {formatTime(row.timestamp)}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-primary/90">
                          {shortHash(row.tool_name)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5">
                          <StatusPill decision={toPillDecision(row.decision)} />
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5">
                          <div className="flex flex-col leading-tight">
                            <span
                              className={`font-sans text-[12px] font-medium ${
                                row.decision === 'block'
                                  ? 'text-[#FECACA]'
                                  : row.decision === 'trim'
                                    ? 'text-[#FDE68A]'
                                    : 'text-primary/85'
                              }`}
                            >
                              {why.label}
                            </span>
                            {why.key && (
                              <span className="font-mono text-[9.5px] text-muted">{why.key}</span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-muted">
                          {row.chars_before !== undefined && row.chars_after !== undefined
                            ? `${row.chars_before}→${row.chars_after}c`
                            : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right text-primary/90">
                          {formatMs(row.shield_ms)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Telemetry Cards */}
          <div className="flex flex-col divide-y divide-hairline md:hidden">
            {pageRows.length === 0 ? (
              <p className="px-4 py-8 text-center font-mono text-[12px] text-muted">
                No matching audit records.
              </p>
            ) : (
              pageRows.map((row, localIdx) => {
                const globalIdx = pageStart + localIdx;
                const isSelected = activeRecord === row;
                const why = getHumanWhy(row.reason);
                return (
                  <button
                    key={`${mode}-m-${globalIdx}`}
                    data-audit-index={globalIdx}
                    type="button"
                    onClick={(e) => selectRecordRow(globalIdx, e.currentTarget, true)}
                    className={`flex w-full flex-col gap-1.5 px-4 py-3 text-left font-mono text-[11.5px] ${
                      isSelected ? 'bg-crimson/[0.08]' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <StatusPill decision={toPillDecision(row.decision)} />
                      <span className="tabular-nums text-primary/90">{formatMs(row.shield_ms)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-primary/85">{shortHash(row.tool_name)}</span>
                      <span
                        className={`font-sans text-[12px] ${
                          row.decision === 'block'
                            ? 'text-[#FECACA]'
                            : row.decision === 'trim'
                              ? 'text-[#FDE68A]'
                              : 'text-muted'
                        }`}
                      >
                        {why.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted">
                      <span>{formatTime(row.timestamp)} UTC</span>
                      {row.chars_before !== undefined && row.chars_after !== undefined ? (
                        <span className="text-trim">
                          {row.chars_before}→{row.chars_after}c · {row.tokens_before}→{row.tokens_after}t
                        </span>
                      ) : (
                        <span>Tap for JSON</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-canvas/70 px-4 py-2.5 font-mono text-[11px] text-muted">
            <span className="tabular-nums">
              {filtered.length === 0
                ? '0 results'
                : `Showing ${pageStart + 1}–${Math.min(pageStart + PAGE_SIZE, filtered.length)} of ${filtered.length}`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => changePage(safePage - 1)}
                aria-label="Previous page"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-surface/60 text-primary transition-colors hover:border-crimson/50 disabled:opacity-35"
              >
                <ChevronLeft size={14} strokeWidth={1.5} />
              </button>
              <span className="min-w-[68px] text-center tabular-nums text-primary/90">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => changePage(safePage + 1)}
                aria-label="Next page"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-surface/60 text-primary transition-colors hover:border-crimson/50 disabled:opacity-35"
              >
                <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </div>

        {/* Desktop Sticky Event Summary + JSON Payload Inspector */}
        <aside
          aria-label="JSON Payload Inspector"
          className="hidden min-w-0 flex-col overflow-hidden rounded-xl border border-hairline bg-[#0A0E17]/[0.82] backdrop-blur-md lg:sticky lg:top-24 lg:flex lg:self-start"
        >
          <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
            <div className="flex items-center gap-2">
              <IconBadge icon={Fingerprint} tone="crimson" size="sm" />
              <h3 className="font-display text-[14.5px] font-semibold text-primary">
                Event Inspector
              </h3>
            </div>
            <button
              type="button"
              data-magnetic
              disabled={!activeRecord}
              onClick={() => void handleCopyJson()}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-hairline bg-canvas/80 px-2.5 font-mono text-[10.5px] uppercase tracking-[0.06em] text-primary transition-colors hover:border-crimson/60 disabled:opacity-40"
            >
              {copied ? (
                <>
                  <Check size={12} strokeWidth={1.5} className="text-allow" />
                  <span className="text-allow">Copied</span>
                </>
              ) : (
                <>
                  <Copy size={12} strokeWidth={1.5} />
                  <span>Copy JSON</span>
                </>
              )}
            </button>
          </div>

          <div className="max-h-[580px] overflow-auto p-4">
            {activeRecord ? (
              <>
                <EventSummaryCard record={activeRecord} />
                <div className="mb-1.5 font-mono text-[9.5px] uppercase tracking-[0.08em] text-muted">
                  Audit Record JSON
                </div>
                {copyError && <p role="status" className="mb-2 text-trim">Copy failed. Check clipboard permissions.</p>}
                <pre className="whitespace-pre-wrap break-all rounded-lg border border-hairline bg-canvas/75 p-3 font-mono text-[11px] leading-relaxed [font-variant-ligatures:none]">
                  {renderHighlightedJson(activeRecord)}
                </pre>
              </>
            ) : (
              <p className="font-mono text-[12px] text-muted">Select an audit row to inspect.</p>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile Tap-to-Open JSON Inspector Sheet */}
      {mobileModalOpen && activeRecord && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Audit record JSON payload"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileModalOpen(false)}
        >
          <div
            ref={dialogRef}
            className="flex max-h-[82svh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-crimson/40 bg-[#0A0E17]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
              <span className="font-display text-[15px] font-semibold text-primary">
                Event Details
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyJson()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-3 font-mono text-[11px] uppercase text-primary"
                >
                  {copied ? <Check size={13} className="text-allow" /> : <Copy size={13} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  ref={closeBtnRef}
                  type="button"
                  onClick={() => setMobileModalOpen(false)}
                  aria-label="Close JSON inspector"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-hairline text-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-crimson/80"
                >
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
            </div>
            <div className="overflow-auto p-4">
              {copyError && <p role="status" className="mb-2 text-trim">Copy failed. Check clipboard permissions.</p>}
              <EventSummaryCard record={activeRecord} />
              <pre className="whitespace-pre-wrap break-all rounded-lg border border-hairline bg-canvas/75 p-3 font-mono text-[11.5px] leading-relaxed [font-variant-ligatures:none]">
                {renderHighlightedJson(activeRecord)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
