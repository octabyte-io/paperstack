import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin } from '../index.js';
import { createTestEnvironment, type TestEnvironment } from './index.js';

// A plugin's settings calls and fact lines in the test environment: settings calls run for the
// Owner and Admins only, on no document, and `ps.plugin.facts` judges each fact line as PaperStack
// judges it, refusing an answer the Facts card would show as "couldn't answer".

const manifest = {
  name: 'facts-teller',
  version: '1.0.0',
  displayName: 'Facts teller',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: [],
  calls: [
    { key: 'facts', label: 'Facts', kind: 'read' },
    { key: 'more', label: 'More facts', kind: 'read' },
    { key: 'rules', label: 'Rules', kind: 'read', where: 'settings' },
  ],
  ui: {
    facts: [
      { key: 'kind', label: 'Kind', call: 'facts' },
      { key: 'size', label: 'Size', call: 'facts' },
      { key: 'pages', label: 'Pages', call: 'more' },
    ],
  },
};

/** What the `facts` and `more` calls answer next, by the document's title. */
const answers = new Map<string, { facts: unknown; more: unknown }>();

const plugin = definePlugin({
  calls: {
    facts: async (call, ctx) => {
      if (call.where !== 'document') throw new Error('facts runs on a document');
      const { title } = await ctx.api.documents.get({ path: { id: call.documentId } });
      return answers.get(title)?.facts as never;
    },
    more: async (call, ctx) => {
      if (call.where !== 'document') throw new Error('more runs on a document');
      const { title } = await ctx.api.documents.get({ path: { id: call.documentId } });
      return answers.get(title)?.more as never;
    },
    rules: (call) => Promise.resolve({ where: call.where, role: call.person.role }),
  },
});

/** A document titled `title` whose fact calls answer `facts` and `more`. */
async function documentAnswering(
  ps: TestEnvironment,
  title: string,
  facts: unknown,
  more: unknown,
) {
  answers.set(title, { facts, more });
  const file = new File([title], `${title}.txt`, { type: 'text/plain' });
  return (await ps.person.documents.upload({ body: { file } })).id;
}

describe('a settings call in the test environment', () => {
  it('runs for the Owner and Admins on no document, refusing Members and Viewers as the api does', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const admin = await ps.addPerson({ name: 'Ada Admin', role: 'admin' });
    const member = await ps.addPerson({ name: 'Max Member', role: 'member' });
    const viewer = await ps.addPerson({ name: 'Vera Viewer', role: 'viewer' });
    const run = (as: PaperStack) => ps.plugin.call('rules', { where: 'settings', as });

    expect(await run(ps.person)).toEqual({ where: 'settings', role: 'owner' });
    expect(await run(admin)).toEqual({ where: 'settings', role: 'admin' });
    for (const refused of [member, viewer]) {
      await expect(run(refused)).rejects.toMatchObject({ status: 403, code: 'not_allowed' });
    }
  });

  it('refuses a settings call sent a document, and a document call sent none, with 400 validation_failed', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await documentAnswering(ps, 'Invoice', {}, {});

    await expect(ps.plugin.call('rules', { documentId, as: ps.person })).rejects.toMatchObject({
      status: 400,
      code: 'validation_failed',
      problem: {
        errors: [
          { field: 'documentId', message: 'Rules runs from the settings page, on no document.' },
        ],
      },
    });
    await expect(ps.plugin.call('facts', { as: ps.person })).rejects.toMatchObject({
      status: 400,
      code: 'validation_failed',
    });
    await expect(
      ps.plugin.call('rules', { where: 'settings', documentId, as: ps.person }),
    ).rejects.toThrow('A call made from the settings section runs on no document');
  });
});

describe('the fact lines in the test environment', () => {
  it('answers each line’s text by its key, null when hidden, each call asked once', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await documentAnswering(
      ps,
      'Scan',
      { kind: 'PDF', size: null },
      { pages: '3' },
    );

    expect(await ps.plugin.facts(documentId, { as: ps.person })).toEqual({
      kind: 'PDF',
      size: null,
      pages: '3',
    });
    expect(ps.apiCalls.filter(({ path }) => path.startsWith('/api/v1/documents/'))).toHaveLength(2);
  });

  it('refuses a value over 200 characters, not one line, not text, or missing, naming each line', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await documentAnswering(
      ps,
      'Long',
      { kind: 'x'.repeat(201), size: 'two\nlines' },
      { pages: 3 },
    );
    const missing = await documentAnswering(ps, 'Missing', { kind: 'PDF' }, { pages: null });

    await expect(ps.plugin.facts(documentId, { as: ps.person })).rejects.toThrow(
      'PaperStack shows these fact lines of Facts teller as “couldn’t answer”: "Kind" (kind): Must be at most 200 characters.; "Size" (size): Must be one line of text.; "Pages" (pages): Must be text or null.',
    );
    await expect(ps.plugin.facts(missing, { as: ps.person })).rejects.toThrow(
      '"Size" (size): The answer has no value for this line.',
    );
  });

  it('refuses an answer that isn’t an object from line keys to text or null', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await documentAnswering(ps, 'Listed', ['PDF'], { pages: '1' });

    await expect(ps.plugin.facts(documentId, { as: ps.person })).rejects.toThrow(
      '"Kind" (kind): The call’s answer must be an object from line keys to text or null.',
    );
  });

  it('rejects with the api’s refusal when a fact call is refused', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await documentAnswering(ps, 'Salary', { kind: 'PDF' }, { pages: '1' });
    await ps.person.access.setDocumentLimited({
      path: { id: documentId },
      body: { limited: true },
    });

    await expect(ps.plugin.facts(documentId, { as: ps.person })).rejects.toMatchObject({
      status: 404,
      code: 'document_not_found',
    });
  });
});
