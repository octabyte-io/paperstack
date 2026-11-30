import { runInThisContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { themeScript } from './theme';

// The system's light or dark setting, as `matchMedia` reports it (jsdom has none): `turn` switches
// it and tells every listener, as the browser does.
const system = { dark: false, listeners: new Set<() => void>() };
const turn = (dark: boolean) => {
  system.dark = dark;
  for (const listener of system.listeners) listener();
};

beforeEach(() => {
  system.dark = false;
  system.listeners.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return system.dark;
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => system.listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => system.listeners.delete(listener),
  }));
  document.documentElement.className = '';
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Runs the inline theme script as the page's <head> does. */
const runThemeScript = () => {
  runInThisContext(themeScript);
};

describe('the inline theme script', () => {
  it('follows the system turning dark and back while the stored choice is System', () => {
    runThemeScript();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    turn(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    turn(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('keeps a fixed choice when the system turns', () => {
    localStorage.setItem('ps-theme', 'light');
    runThemeScript();
    turn(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('follows the choice stored after it ran', () => {
    runThemeScript();
    localStorage.setItem('ps-theme', 'dark');
    turn(false);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
