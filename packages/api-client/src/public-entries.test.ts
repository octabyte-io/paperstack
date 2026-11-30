// The promise covers every export of every public entry, so the client offers exactly the entries it
// promises, and the one a script reaches experimental parts through.
import { expect, it } from 'vitest';

import clientPackage from '../package.json' with { type: 'json' };

it('offers exactly the promised entries and the experimental one', () => {
  expect(Object.keys(clientPackage.exports)).toEqual(['.', './node', './experimental']);
});

it('offers nothing experimental at 1.0', async () => {
  expect(Object.keys(await import('./experimental/index.js'))).toEqual([]);
});
