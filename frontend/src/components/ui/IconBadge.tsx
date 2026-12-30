import type { LucideIcon } from 'lucide-react';

interface IconBadgeProps {
  icon: LucideIcon;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'neutral' | 'crimson' | 'allow' | 'trim';
  className?: string;
}

const CONTAINER_SIZES = {
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-10 w-10 rounded-lg',
  lg: 'h-12 w-12 rounded-xl',
} as const;

const ICON_SIZES = {
  sm: 16,
  md: 18,
  lg: 22,
} as const;

const TONES = {
  neutral: 'border-white/10 bg-white/[0.03] text-primary',
  crimson: 'border-crimson/35 bg-crimson/10 text-crimson shadow-[0_0_20px_-8px_rgba(239,68,68,0.6)]',
  allow: 'border-allow/35 bg-allow/10 text-allow',
  trim: 'border-trim/35 bg-trim/10 text-trim',
} as const;

/** Uniform dark hairline badge framing Lucide line icons at strokeWidth={1.5}. */
export function IconBadge({
  icon: Icon,
  size = 'sm',
  tone = 'neutral',
  className = '',
}: IconBadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border ${CONTAINER_SIZES[size]} ${TONES[tone]} ${className}`}
      aria-hidden="true"
    >
      <Icon size={ICON_SIZES[size]} strokeWidth={1.5} />
    </span>
  );
}

