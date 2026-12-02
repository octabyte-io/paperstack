// The Invoice checker's tests, as "Build your first plugin" writes them. Each one starts a test
// environment: a PaperStack kept in memory with the plugin installed and turned on.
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

/** The names of the tags on the document `id`. */
async function tagsOn(ps: TestEnvironment, id: string) {
  const document = await ps.person.documents.get({ path: { id } });
  return document.tags.map((tag) => tag.name);
}

it('tags an invoice "invoice"', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });

  const invoice = await upload(ps, 'Invoice March.pdf');
  await ps.settle();

  expect(await tagsOn(ps, invoice.id)).toEqual(['invoice']);
  expect(ps.log).toContainEqual({
    level: 'info',
    message: `Tagged document ${invoice.id} as an invoice`,
  });
});

it('leaves every other document alone', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });

  const photo = await upload(ps, 'Holiday photo.pdf');
  await ps.settle();

  expect(await tagsOn(ps, photo.id)).toEqual([]);
});

it('uses the tag there already, whatever its case', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  await ps.person.tags.create({ body: { name: 'Invoice' } });

  const first = await upload(ps, 'ACME invoice 42.pdf');
  const second = await upload(ps, 'Invoice April.pdf');
  await ps.settle();

  expect(await tagsOn(ps, first.id)).toEqual(['Invoice']);
  expect(await tagsOn(ps, second.id)).toEqual(['Invoice']);
});

it('tells the document page whether the document is an invoice', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const invoice = await upload(ps, 'Invoice March.pdf');
  const photo = await upload(ps, 'Holiday photo.pdf');

  const asked = (documentId: string) => ps.plugin.call('invoice', { documentId, as: ps.person });

  expect(await asked(invoice.id)).toEqual({ invoice: true });
  expect(await asked(photo.id)).toEqual({ invoice: false });
});
