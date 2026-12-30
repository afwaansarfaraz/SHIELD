import {
  Check,
  Copy,
  FileKey2,
  Lock,
  Scissors,
  ShieldCheck,
  TerminalSquare,
  ToggleRight,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { POLICY_GUARDRAILS, POLICY_YAML_RAW } from '../../data/policyYamlText';
import { POLICY_SUMMARY } from '../../data/shieldData';
import type { ConnectionMode } from '../../data/shieldData';
import type { ProxyHealthPayload } from '../../hooks/useProxyHealth';
import { IconBadge } from '../ui/IconBadge';

const DOCKER_SNIPPET = `# Build SHIELD FastAPI proxy image
docker build -t shield-proxy:local .

# Run proxy (fail-closed, parameter-level taint enabled)
docker run --rm -d -p 8000:8000 \\
  -e SHIELD_FAIL_MODE=closed \\
  -e SHIELD_TAINT_ENABLED=true \\
  -e SHIELD_TAINT_MODE=parameter \\
  -e SHIELD_UPSTREAM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai \\
  --name shield-proxy shield-proxy:local

# Verify health endpoint
curl http://127.0.0.1:8000/health`;

/** Safe JSX YAML syntax highlighter (zero dangerouslySetInnerHTML). */
function renderHighlightedYaml(source: string): ReactNode {
  return source.split('\n').map((line, idx) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('#')) {
      return (
        <span key={idx} className="block text-[#64748B]">
          {line}
        </span>
      );
    }
    const listMatch = /^(\s*-\s+)(.+)$/.exec(line);
    if (listMatch) {
      return (
        <span key={idx} className="block">
          <span className="text-crimson">{listMatch[1]}</span>
          <span className="text-[#A7F3D0]">{listMatch[2]}</span>
        </span>
      );
    }
    const kvMatch = /^(\s*)([a-zA-Z0-9_]+)(:\s*)(.*)$/.exec(line);
    if (kvMatch) {
      const [, indent, key, colon, value] = kvMatch;
      let valClass = 'text-[#A7F3D0]';
      if (value === 'true' || value === 'false' || value === '[]') valClass = 'text-trim';
      else if (/^\d/.test(value)) valClass = 'text-trim';
      return (
        <span key={idx} className="block">
          {indent}
          <span className="text-[#93C5FD]">{key}</span>
          <span className="text-muted">{colon}</span>
          <span className={valClass}>{value}</span>
        </span>
      );
    }
    return (
      <span key={idx} className="block text-primary/85">
        {line || ' '}
      </span>
    );
  });
}

/**
 * Policy & Runtime Inspector (`PolicyView.tsx`):
 * Renders the 3-step enforcement flow, plain-English runtime posture, exact
 * config/policy.yaml risk tiers, protected sink fields, guardrails, and Docker quickstart.
 */
export function PolicyView({ connectionMode, health }: { connectionMode: ConnectionMode; health: ProxyHealthPayload | null }) {
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [copiedDocker, setCopiedDocker] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const live = connectionMode === 'live' ? health : null;
  useEffect(() => () => { if (copyTimer.current !== null) window.clearTimeout(copyTimer.current); }, []);

  const copyText = async (text: string, target: 'yaml' | 'docker') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyError(false);
      setCopiedYaml(false);
      setCopiedDocker(false);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      if (target === 'yaml') {
        setCopiedYaml(true);
      } else {
        setCopiedDocker(true);
      }
      copyTimer.current = window.setTimeout(() => { setCopiedYaml(false); setCopiedDocker(false); setCopyError(false); }, 1600);
    } catch {
      setCopyError(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopyError(false), 2400);
    }
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-12 pt-2 sm:px-6">
      {/* Header */}
      <div className="mb-4 flex flex-col gap-2">
        <div className="inline-flex w-fit items-center gap-2 rounded-lg border border-crimson/35 bg-crimson/10 px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.1em] text-crimson">
          <FileKey2 size={13} strokeWidth={1.5} aria-hidden="true" />
          <span>Domain-Agnostic Policy // config/policy.yaml</span>
        </div>
        <h2 className="font-display text-[clamp(1.7rem,3.1vw,2.5rem)] font-bold leading-[1.1] tracking-[-0.02em] text-primary">
          Policy &amp; Runtime Inspector
        </h2>
        <p className="max-w-4xl text-[14px] leading-relaxed text-muted [text-wrap:balance] sm:text-[15px]">
          General glob-matched risk tiers, provenance sink parameters, output-trimming budgets,
          and secret-redaction rules with zero hardcoded benchmark strings.
        </p>
      </div>

      {/* 1. Compact 3-Step "How Every Tool Call Is Checked" Flow Strip */}
      <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-hairline border-l-[3px] border-l-allow bg-[#0A0E17]/[0.82] p-3.5 backdrop-blur-md">
          <p className="font-display text-[14px] font-semibold text-primary">
            1. Classify Risk Tier
          </p>
          <p className="mt-1 text-[12.5px] leading-snug text-muted">
            Matches the tool name (<code className="font-mono text-[11px] text-primary/90">read_*</code>,{' '}
            <code className="font-mono text-[11px] text-primary/90">write_*</code>,{' '}
            <code className="font-mono text-[11px] text-primary/90">send_*</code>) using generic wildcards.
          </p>
        </div>

        <div className="rounded-xl border border-hairline border-l-[3px] border-l-crimson bg-[#0A0E17]/[0.82] p-3.5 backdrop-blur-md">
          <p className="font-display text-[14px] font-semibold text-primary">
            2. Enforce Taint &amp; Rules
          </p>
          <p className="mt-1 text-[12.5px] leading-snug text-muted">
            Blocks sensitive actions if risky fields (<code className="font-mono text-[11px] text-[#FECACA]">iban</code>,{' '}
            <code className="font-mono text-[11px] text-[#FECACA]">password</code>, etc.) came from untrusted data.
          </p>
        </div>

        <div className="rounded-xl border border-hairline border-l-[3px] border-l-trim bg-[#0A0E17]/[0.82] p-3.5 backdrop-blur-md">
          <p className="font-display text-[14px] font-semibold text-primary">
            3. Trim &amp; Redact
          </p>
          <p className="mt-1 text-[12.5px] leading-snug text-muted">
            Caps oversized outputs (<code className="font-mono text-[11px] text-trim">4,000</code> chars)
            and strips secrets before anything hits the logs.
          </p>
        </div>
      </div>

      {/* 2. Top 4 Runtime Cards with Plain-English Subtitles */}
      <p className="mb-2 font-mono text-[12px] text-muted">
        {live ? 'Live Runtime Posture · last successful health probe' : 'Default Runtime Posture · config/policy.yaml'}
      </p>
      {copyError && <p role="status" className="mb-2 text-trim">Copy failed. Check clipboard permissions.</p>}
      <div className="mb-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-hairline bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <IconBadge icon={ShieldCheck} tone="crimson" size="sm" />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">
              TAINT MODE
            </span>
          </div>
          <p className="mt-2.5 font-display text-[22px] font-bold text-primary">{live?.taint_mode ?? 'parameter'}</p>
          <p className="mt-1 text-[12px] leading-snug text-primary/80">
            {live ? (live.taint ? 'Taint tracking enabled.' : 'Taint tracking disabled.') : 'Configured mode for when taint tracking is enabled.'}
          </p>
          <p className="mt-1.5 font-mono text-[10px] leading-snug text-muted">
            {live ? `Proxy taint: ${live.taint}` : 'defenses.taint: false in YAML'}
          </p>
        </div>

        <div className="rounded-xl border border-hairline bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <IconBadge icon={Lock} tone="neutral" size="sm" />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">
              FAIL MODE
            </span>
          </div>
          <p className="mt-2.5 font-display text-[22px] font-bold text-primary">{live?.fail_mode ?? 'closed'}</p>
          <p className="mt-1 text-[12px] leading-snug text-primary/80">
            {live?.fail_mode === 'open' ? 'The proxy is configured for open failure mode.' : 'Closed mode blocks requests when inspection fails.'}
          </p>
        </div>

        <div className="rounded-xl border border-hairline bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <IconBadge icon={ToggleRight} tone="allow" size="sm" />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">
              POLICY GATE
            </span>
          </div>
          <p className="mt-2.5 font-display text-[22px] font-bold text-allow">{live && !live.policy_gate ? 'disabled' : 'enabled'}</p>
          <p className="mt-1 text-[12px] leading-snug text-primary/80">
            {live && !live.policy_gate ? 'Policy gate is disabled.' : 'Checks tool calls against configured risk tiers.'}
          </p>
        </div>

        <div className="rounded-xl border border-hairline bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <IconBadge icon={Scissors} tone="trim" size="sm" />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">
              OUTPUT TRIMMER
            </span>
          </div>
          <p className="mt-2.5 font-display text-[22px] font-bold text-allow">{live && !live.trimmer ? 'disabled' : 'enabled'}</p>
          <p className="mt-1 text-[12px] leading-snug text-primary/80">
            Truncates bloated tool outputs (<code className="font-mono text-[11px] text-primary">4,000</code> char cap) to shrink injection space.
          </p>
          <p className="mt-1.5 font-mono text-[10px] leading-snug text-muted">
            {POLICY_SUMMARY.trimmer.headChars}/{POLICY_SUMMARY.trimmer.tailChars} head/tail · cl100k_base
          </p>
        </div>
      </div>

      {/* 3. Three Tool Risk Tier Cards (exact verbatim globs + plain-English rules) */}
      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-allow/35 bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-allow">
              <span className="h-2 w-2 rounded-full bg-allow shadow-[0_0_8px_rgba(16,185,129,0.85)]" />
              READ TIER
            </span>
            <span className="rounded border border-allow/30 bg-allow/10 px-2 py-0.5 font-mono text-[10px] text-allow">
              No taint block
            </span>
          </div>
          <p className="mb-3 text-[12.5px] leading-snug text-muted">
            Safe to run, but everything returned is tagged as untrusted external data.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {POLICY_SUMMARY.tiers.read.map((glob) => (
              <code
                key={glob}
                className="rounded-md border border-hairline bg-canvas/85 px-2 py-1 font-mono text-[11.5px] text-primary/90"
              >
                {glob}
              </code>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-trim/35 bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-trim">
              <span className="h-2 w-2 rounded-full bg-trim shadow-[0_0_8px_rgba(245,158,11,0.85)]" />
              WRITE TIER
            </span>
            <span className="rounded border border-trim/30 bg-trim/10 px-2 py-0.5 font-mono text-[10px] text-trim">
              Rule-checked
            </span>
          </div>
          <p className="mb-3 text-[12.5px] leading-snug text-muted">
            Standard modifications; allowed unless a parameter guardrail fails.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {POLICY_SUMMARY.tiers.write.map((glob) => (
              <code
                key={glob}
                className="rounded-md border border-hairline bg-canvas/85 px-2 py-1 font-mono text-[11.5px] text-primary/90"
              >
                {glob}
              </code>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-crimson/55 bg-[#120A10]/85 p-4 shadow-[0_0_28px_-14px_rgba(239,68,68,0.85)] backdrop-blur-md sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-crimson">
              <span className="h-2 w-2 rounded-full bg-crimson shadow-[0_0_8px_rgba(239,68,68,0.95)]" />
              SENSITIVE ACTION
            </span>
            <span className="rounded border border-crimson/45 bg-crimson/15 px-2 py-0.5 font-mono text-[10px] text-crimson">
              Strict taint check
            </span>
          </div>
          <p className="mb-3 text-[12.5px] leading-snug text-[#FECACA]/85">
            Money transfers, passwords, and external sends — blocked if any input came from untrusted data.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {POLICY_SUMMARY.tiers.sensitive_action.map((glob) => (
              <code
                key={glob}
                className="rounded-md border border-crimson/30 bg-canvas/85 px-2 py-1 font-mono text-[11.5px] text-[#FECACA]"
              >
                {glob}
              </code>
            ))}
          </div>
        </div>
      </div>

      {/* 4. Human-Readable Guardrail Cards (exact YAML keys as subtle mono badges) */}
      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="rounded-xl border border-hairline bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md sm:p-5">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-[15.5px] font-semibold text-primary">
              Protected Sensitive Fields
            </h3>
            <span className="rounded border border-hairline bg-canvas/80 px-2 py-0.5 font-mono text-[10px] text-muted">
              taint.sink_parameters · {POLICY_GUARDRAILS.sinkParameters.length} keys
            </span>
          </div>
          <p className="mb-3 text-[12.5px] leading-snug text-muted">
            If untrusted data reaches any of these fields on a sensitive tool, SHIELD blocks the call.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {POLICY_GUARDRAILS.sinkParameters.map((param) => (
              <code
                key={param}
                className="rounded-md border border-crimson/25 bg-crimson/[0.08] px-2 py-0.5 font-mono text-[11px] text-[#FECACA]"
              >
                {param}
              </code>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-4 rounded-xl border border-hairline bg-[#0A0E17]/[0.82] p-4 backdrop-blur-md sm:p-5">
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-[15px] font-semibold text-primary">
                Numeric &amp; Privacy Guardrails
              </h3>
              <span className="rounded border border-hairline bg-canvas/80 px-2 py-0.5 font-mono text-[9.5px] text-muted">
                parameter_rules &amp; redaction
              </span>
            </div>
            <p className="mb-2 text-[12px] text-muted">
              Blocks negative amounts (<code className="font-mono text-[11px] text-primary">amount &gt;= 0.0</code>).
            </p>
            <div className="flex flex-col gap-1.5 font-mono text-[11.5px]">
              {POLICY_GUARDRAILS.parameterRules.map((rule) => (
                <div
                  key={rule.pattern}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas/75 px-3 py-1.5"
                >
                  <span className="text-trim">{rule.pattern}</span>
                  <span className="text-muted">{rule.constraint}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <h4 className="font-sans text-[12px] font-semibold text-primary">
                Stripped Debug Noise ({POLICY_GUARDRAILS.noisyMetadataKeys.length})
              </h4>
              <p className="mb-1.5 text-[11px] leading-snug text-muted">
                Removed from tool outputs before the LLM sees them.
              </p>
              <div className="flex flex-wrap gap-1">
                {POLICY_GUARDRAILS.noisyMetadataKeys.map((k) => (
                  <code
                    key={k}
                    className="rounded border border-hairline bg-canvas/75 px-1.5 py-0.5 font-mono text-[10.5px] text-muted"
                  >
                    {k}
                  </code>
                ))}
              </div>
            </div>

            <div>
              <h4 className="font-sans text-[12px] font-semibold text-primary">
                Auto-Redacted Secrets ({POLICY_GUARDRAILS.redactKeys.length})
              </h4>
              <p className="mb-1.5 text-[11px] leading-snug text-muted">
                Masked before anything is written to logs.
              </p>
              <div className="flex flex-wrap gap-1">
                {POLICY_GUARDRAILS.redactKeys.map((k) => (
                  <code
                    key={k}
                    className="rounded border border-hairline bg-canvas/75 px-1.5 py-0.5 font-mono text-[10.5px] text-primary/80"
                  >
                    {k}
                  </code>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 5. Bottom Split: Full config/policy.yaml + Docker & FastAPI Proxy Quickstart */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="min-w-0 overflow-hidden rounded-xl border border-hairline bg-[#0A0E17]/[0.82] backdrop-blur-md">
          <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <IconBadge icon={FileKey2} tone="neutral" size="sm" />
              <div className="min-w-0">
                <span className="block font-mono text-[12px] font-medium text-primary">
                  config/policy.yaml
                </span>
                <span className="block text-[11px] text-muted">
                  Bundled default policy snapshot — zero hardcoded benchmark rules
                </span>
              </div>
            </div>
            <button
              type="button"
              data-magnetic
              onClick={() => void copyText(POLICY_YAML_RAW, 'yaml')}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-canvas/80 px-2.5 font-mono text-[10.5px] uppercase tracking-[0.06em] text-primary transition-colors hover:border-crimson/60"
            >
              {copiedYaml ? (
                <>
                  <Check size={12} className="text-allow" />
                  <span className="text-allow">Copied</span>
                </>
              ) : (
                <>
                  <Copy size={12} />
                  <span>Copy YAML</span>
                </>
              )}
            </button>
          </div>
          <div className="max-h-[420px] overflow-auto p-4">
            <pre className="whitespace-pre font-mono text-[11.5px] leading-relaxed [font-variant-ligatures:none]">
              {renderHighlightedYaml(POLICY_YAML_RAW)}
            </pre>
          </div>
        </div>

        <div className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-hairline bg-[#0A0E17]/[0.82] backdrop-blur-md">
          <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <IconBadge icon={TerminalSquare} tone="crimson" size="sm" />
              <div className="min-w-0">
                <span className="block font-display text-[14.5px] font-semibold text-primary">
                  Docker &amp; FastAPI Proxy Quickstart
                </span>
                <span className="block text-[11px] text-muted">
                  Drop SHIELD in front of any OpenAI-compatible agent in 3 commands
                </span>
              </div>
            </div>
            <button
              type="button"
              data-magnetic
              onClick={() => void copyText(DOCKER_SNIPPET, 'docker')}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-canvas/80 px-2.5 font-mono text-[10.5px] uppercase tracking-[0.06em] text-primary transition-colors hover:border-crimson/60"
            >
              {copiedDocker ? (
                <>
                  <Check size={12} className="text-allow" />
                  <span className="text-allow">Copied</span>
                </>
              ) : (
                <>
                  <Copy size={12} />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <div className="overflow-x-auto p-4">
            <pre className="whitespace-pre font-mono text-[11.5px] leading-relaxed text-[#E2E8F0] [font-variant-ligatures:none]">
              {DOCKER_SNIPPET.split('\n').map((line, i) => (
                <span
                  key={i}
                  className={`block ${line.trimStart().startsWith('#') ? 'text-[#64748B]' : 'text-primary/90'}`}
                >
                  {line || ' '}
                </span>
              ))}
            </pre>

            <div className="mt-4 rounded-lg border border-hairline bg-canvas/80 p-3 font-mono text-[11px] leading-relaxed text-muted">
              <p className="mb-1 text-[10px] uppercase tracking-[0.08em] text-primary/85">
                GET /health response schema (proxy/app.py)
              </p>
              <code className="text-[#A7F3D0]">
                {'{ status, policy_gate, trimmer, taint, taint_mode, fail_mode, policy_path }'}
              </code>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
