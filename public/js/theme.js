import { state } from './state.js';

export function initTheme() {
  const theme = getStoredTheme();
  const mode = getStoredMode();
  applyTheme(theme, mode, false);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(document.documentElement.dataset.theme, document.documentElement.dataset.mode, false));
}

export function applyTheme(theme, mode, persist = true) {
  if (!state.themes.includes(theme)) theme = 'lavender';
  if (!state.modes.includes(mode)) mode = 'system';
  const resolved = mode === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.mode = mode;
  document.documentElement.dataset.resolvedMode = resolved;
  document.documentElement.style.colorScheme = resolved;
  requestAnimationFrame(() => {
    const themeColor = getComputedStyle(document.documentElement).getPropertyValue('--color-background').trim()
      || getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
      || (resolved === 'dark' ? '#15121A' : '#FFFBFF');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor);
  });
  if (persist) {
    storePreference('nestiku-theme', theme);
    storePreference('nestiku-mode', mode);
  }
}

export function getStoredTheme() { return preference('nestiku-theme') || 'lavender'; }
export function getStoredMode() { return preference('nestiku-mode') || 'system'; }

export function preference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function storePreference(key,value) {
  try {
    if (value) localStorage.setItem(key,value);
    else localStorage.removeItem(key);
  } catch { /* Preferences remain usable for the current page. */ }
}
