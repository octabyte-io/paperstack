// The promise covers every export of every public entry, so the SDK offers exactly the entries it
// promises. How a plugin UI file is built belongs to `paperstack build`'s package, not here. The
// published package.json carries `publishConfig.exports` in place of `exports`, so `/core`, which
// only PaperStack's own apps read (ADR 0158), is never published.
import { expect, it } from 'vitest';

import sdkPackage from '../package.json' with { type: 'json' };

const promised = [
  '.',
  './data',
  './manifest',
  './ui',
  './testing',
  './experimental',
  './manifest.schema.json',
];

it('publishes exactly the promised entries', () => {
  expect(Object.keys(sdkPackage.publishConfig.exports)).toEqual(promised);
});

it('offers the workspace the promised entries, the same, and `/core` beside them', () => {
  const { './core': core, ...rest } = sdkPackage.exports;

  expect(rest).toEqual(sdkPackage.publishConfig.exports);
  expect(core).toEqual({ types: './dist/core/index.d.ts', default: './dist/core/index.js' });
});

it('offers nothing experimental at 1.0', async () => {
  expect(Object.keys(await import('./experimental/index.js'))).toEqual([]);
});
