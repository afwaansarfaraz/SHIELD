import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'rgb(var(--bg-canvas-rgb) / <alpha-value>)',
        surface: 'rgb(var(--bg-surface-rgb) / <alpha-value>)',
        hairline: 'var(--border-hairline)',
        crimson: {
          DEFAULT: 'rgb(var(--accent-crimson-rgb) / <alpha-value>)',
          glow: 'rgba(239, 68, 68, 0.35)',
        },
        allow: 'rgb(var(--status-allow-rgb) / <alpha-value>)',
        trim: 'rgb(var(--status-trim-rgb) / <alpha-value>)',
        primary: 'rgb(var(--text-primary-rgb) / <alpha-value>)',
        muted: 'rgb(var(--text-muted-rgb) / <alpha-value>)',
        mesh: {
          start: 'var(--mesh-threads-start)',
          end: 'var(--mesh-threads-end)',
        },
      },
      fontFamily: {
        display: ['"Clash Display"', 'system-ui', 'sans-serif'],
        logo: ['"Michroma"', 'system-ui', 'sans-serif'],
        sans: ['"Satoshi"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderColor: {
        hairline: 'rgba(255, 255, 255, 0.08)',
      },
      boxShadow: {
        'crimson-edge': '0 0 0 1px rgba(239, 68, 68, 0.55), 0 0 24px -6px rgba(239, 68, 68, 0.45)',
        'glass-nav': '0 8px 32px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
      },
    },
  },
  plugins: [],
} satisfies Config;
