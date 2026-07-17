import { useLayoutEffect, useState } from 'preact/hooks';
import './ThemeToggle.css';

type Theme = 'light' | 'dark';

const STORAGE_KEY = 'th-theme';

function SunIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="4.5" stroke="currentColor" stroke-width="2" />
      <path
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.55 1.55M17.55 17.55l1.55 1.55M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.55-1.55M17.55 6.45l1.55-1.55"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        fill="currentColor"
        d="M20.4 14.7A8.9 8.9 0 0 1 9.3 3.6a.75.75 0 0 0-.9-.98A9.4 9.4 0 1 0 21.4 15.6a.75.75 0 0 0-1-.9Z"
      />
    </svg>
  );
}

export default function ThemeToggle() {
  // Always starts as 'light', matching the statically pre-rendered markup —
  // reading the real theme here instead would mismatch what the server
  // rendered (it has no access to localStorage/data-theme) and Preact's
  // hydration would try to reconcile two different icons, which is what
  // caused the icons to flicker/overlap on reload.
  const [theme, setTheme] = useState<Theme>('light');

  // Runs once, right after hydration and before paint: syncs our state to
  // whatever the anti-FOUC inline script (in BaseLayout.astro) already
  // applied to <html data-theme>, with no visible flash and no hydration
  // mismatch (this is a plain post-mount update, not part of the hydration
  // diff itself).
  useLayoutEffect(() => {
    const current = document.documentElement.getAttribute('data-theme');
    if (current === 'dark') setTheme('dark');
  }, []);

  function toggle() {
    setTheme((current) => {
      const next: Theme = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // localStorage may be unavailable (private mode); theme just won't persist.
      }
      return next;
    });
  }

  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      class="theme-toggle"
      onClick={toggle}
      aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      title={isDark ? 'Modo claro' : 'Modo oscuro'}
    >
      <span class="theme-toggle-thumb">{isDark ? <MoonIcon /> : <SunIcon />}</span>
    </button>
  );
}
