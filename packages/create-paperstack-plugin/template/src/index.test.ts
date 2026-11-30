// The plugin's own tests, run by `npm test`. Each one starts a test environment: a PaperStack kept
// in memory with the plugin installed and turned on, set up through `ps.person` as a person would.
// A change sends its events, `ps.settle()` lets the plugin handle them, and the test reads back
// plain lists such as `ps.log`.
import {
  createTestEnvironment,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import plugin from './index.js';

/** Uploads a file called `name` as the Owner; its bytes don't matter here. */
const upload = (ps: TestEnvironment, name: string) =>
  ps.person.documents.upload({
    body: { file: new File(['%PDF-1.7'], name, { type: 'application/pdf' }) },
  });

it('logs each new document', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });

  const document = await upload(ps, 'Invoice.pdf');
  await ps.settle();

  expect(ps.log).toContainEqual({
    level: 'info',
    message: `New document ${document.id} (application/pdf)`,
  });
});

it('says hello when someone presses Say hello', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const document = await upload(ps, 'Invoice.pdf');

  const answer = await ps.plugin.call('hello', { documentId: document.id, as: ps.person });

  expect(answer).toEqual({ message: 'Hello from {{name}}' });
});
