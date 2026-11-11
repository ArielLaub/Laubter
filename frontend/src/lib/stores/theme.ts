import { writable } from 'svelte/store';
import { browser } from '$app/environment';

type Theme = 'dark' | 'light';

function getInitialTheme(): Theme {
  if (browser) {
    const stored = localStorage.getItem('laubter-theme');
    if (stored === 'light' || stored === 'dark') return stored;
  }
  return 'dark';
}

export const theme = writable<Theme>(getInitialTheme());

export function toggleTheme(): void {
  theme.update(t => {
    const next = t === 'dark' ? 'light' : 'dark';
    if (browser) localStorage.setItem('laubter-theme', next);
    return next;
  });
}

export function applyTheme(t: Theme): void {
  if (!browser) return;
  document.documentElement.classList.toggle('light', t === 'light');
}
