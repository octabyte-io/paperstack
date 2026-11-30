// The Developer guide's "Starting a test environment" example, run as written: the whole file as
// an author's project has it, importing the SDK by its package name.
import { readFileSync } from 'node:fs';

import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { expect, it } from 'vitest';

import plugin from './index.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
  scopes: string[];
};

it('tags an uploaded PDF', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  const document = await ps.person.documents.get({ path: { id } });
  expect(document.tags.map((tag) => tag.name)).toEqual(['PDF']);
});
