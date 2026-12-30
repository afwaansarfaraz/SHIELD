import { CheckCircle2, Scissors, ShieldX } from 'lucide-react';

import type { DecisionKind } from '../../data/shieldData';

interface StatusPillProps {
  decision: DecisionKind;
  label?: string;
  showIcon?: boolean;
  className?: string;
}

const STYLES: Record<
  DecisionKind,
  {
    wrapper: string;
    dot: string;
    Icon: typeof CheckCircle2;
  }
> = {
  ALLOW: {
    wrapper: 'border-allow/35 bg-allow/10 text-allow shadow-[0_0_16px_-6px_rgba(16,185,129,0.55)]',
    dot: 'bg-allow shadow-[0_0_8px_rgba(16,185,129,0.85)]',
    Icon: CheckCircle2,
  },
  TRIM: {
    wrapper: 'border-trim/35 bg-trim/10 text-trim shadow-[0_0_16px_-6px_rgba(245,158,11,0.55)]',
    dot: 'bg-trim shadow-[0_0_8px_rgba(245,158,11,0.85)]',
    Icon: Scissors,
  },
  BLOCK: {
    wrapper: 'border-crimson/40 bg-crimson/10 text-crimson shadow-[0_0_16px_-6px_rgba(239,68,68,0.6)]',
    dot: 'bg-crimson shadow-[0_0_8px_rgba(239,68,68,0.9)]',
    Icon: ShieldX,
  },
};

export function StatusPill({ decision, label, showIcon = false, className = '' }: StatusPillProps) {
  const { wrapper, dot, Icon } = STYLES[decision];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.06em] whitespace-nowrap ${wrapper} ${className}`}
    >
      {showIcon ? (
        <Icon size={13} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
      ) : (
        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dot}`} aria-hidden="true" />
      )}
      <span>{label ?? decision}</span>
    </span>
  );
}

