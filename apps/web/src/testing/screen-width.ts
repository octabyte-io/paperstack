import { vi } from 'vitest';

/**
 * Fakes the screen's width for components that ask `matchMedia` (jsdom has none): phone width when
 * `phone`, else wider. Undo with `vi.unstubAllGlobals()`.
 */
export function fakeScreenWidth(phone: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query.includes('width <'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}
