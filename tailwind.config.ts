import type { Config } from 'tailwindcss';

/**
 * ORDERWISE — "Modern Enterprise Workspace" design tokens.
 * brand  = deep indigo/navy for navigation and structure
 * canvas = very light cool grey page background; surface = white workspaces
 * ink    = slate text; mute = secondary text and lines
 * accent = restrained teal-blue for interactive elements
 * ember  = ORDERWISE identity accent (used sparingly)
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: '#1B2445', 950: '#11182F', 900: '#161E3A', 800: '#1F2A50', 700: '#2A3763', 600: '#3B4A7C', 300: '#A9B4D6', 200: '#C9D0E6' },
        canvas: { DEFAULT: '#F3F5F9', 50: '#F8FAFC', 100: '#F3F5F9', 200: '#E9EDF3' },
        surface: { DEFAULT: '#FFFFFF' },
        ink: { DEFAULT: '#0F172A', 700: '#1E293B', 600: '#334155' },
        mute: { DEFAULT: '#64748B', 300: '#94A3B8', 200: '#DCE2EA', 100: '#EBEFF4' },
        accent: { DEFAULT: '#0E6E86', 600: '#0A5A6E', 100: '#D3ECF1', 50: '#EEF7F9' },
        ember: { DEFAULT: '#C2572B', 100: '#F8E3D9' },
        ok: { DEFAULT: '#15803D', 100: '#DDF3E4' },
        warn: { DEFAULT: '#B45309', 100: '#FDF0D5' },
        bad: { DEFAULT: '#B91C1C', 100: '#FBE3E1' },
        info: { DEFAULT: '#1D4ED8', 100: '#E0E8FB' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      fontSize: { '2xs': ['0.6875rem', '1rem'] },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 1px 1px rgba(15, 23, 42, 0.03)',
        pop: '0 12px 32px -8px rgba(15, 23, 42, 0.22), 0 2px 6px rgba(15, 23, 42, 0.08)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0', transform: 'translateY(2px)' }, to: { opacity: '1', transform: 'none' } },
        'slide-in': { from: { transform: 'translateX(24px)', opacity: '0' }, to: { transform: 'none', opacity: '1' } },
        shimmer: { '0%': { backgroundPosition: '-400px 0' }, '100%': { backgroundPosition: '400px 0' } },
      },
      animation: { 'fade-in': 'fade-in 140ms ease-out', 'slide-in': 'slide-in 180ms ease-out', shimmer: 'shimmer 1.3s linear infinite' },
    },
  },
  plugins: [],
} satisfies Config;
