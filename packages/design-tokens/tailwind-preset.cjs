/**
 * Optional Tailwind preset for apps that adopt Tailwind CSS.
 *
 * Maps Tailwind theme colors/fonts to the CSS custom properties defined in
 * src/tokens.css, instead of duplicating hex values here — the CSS file
 * stays the single source of truth. Import tokens.css once (e.g. in the
 * base layout) alongside this preset.
 *
 * Usage (tailwind.config.cjs):
 *   module.exports = {
 *     presets: [require('@talentohumano/design-tokens/tailwind-preset.cjs')],
 *     content: ['./src/**\/*.{astro,html,js,jsx,ts,tsx}'],
 *   };
 */
module.exports = {
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: 'var(--th-color-primary)',
          hover: 'var(--th-color-primary-hover)',
          active: 'var(--th-color-primary-active)',
        },
        surface: 'var(--th-color-surface)',
        border: 'var(--th-color-border)',
        success: 'var(--th-color-success)',
        warning: 'var(--th-color-warning)',
        error: 'var(--th-color-error)',
        info: 'var(--th-color-info)',
      },
      textColor: {
        DEFAULT: 'var(--th-color-text)',
        muted: 'var(--th-color-text-muted)',
        'on-primary': 'var(--th-color-on-primary)',
      },
      fontFamily: {
        sans: 'var(--th-font-sans)',
        mono: 'var(--th-font-mono)',
      },
      borderRadius: {
        sm: 'var(--th-radius-sm)',
        md: 'var(--th-radius-md)',
        lg: 'var(--th-radius-lg)',
      },
      boxShadow: {
        sm: 'var(--th-shadow-sm)',
        md: 'var(--th-shadow-md)',
      },
    },
  },
};
