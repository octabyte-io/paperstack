import { describe, expect, it } from 'vitest';

import { definePlugin } from '../index.js';
import { createTestEnvironment, sectionProps } from './index.js';

// `sectionProps()` for each place a plugin draws a screen: a tab gets a details-panel section's
// props, and a settings section gets none of the document and runs only settings calls, as
// PaperStack's settings page runs them.

const manifest = {
  name: 'my-plugin',
  version: '1.2.0',
  displayName: 'My plugin',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: [],
  calls: [
    { key: 'history', label: 'History', kind: 'read' },
    { key: 'rules', label: 'Rules', kind: 'read', where: 'settings' },
  ],
};

const plugin = definePlugin({
  calls: {
    history: (call) => Promise.resolve({ where: call.where, documentId: call.documentId }),
    rules: (call) => Promise.resolve({ where: call.where, role: call.person.role }),
  },
});

describe('sectionProps for a tab', () => {
  it('gives a tab the props of a section, with its document', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const file = new File(['Invoice'], 'Invoice.txt', { type: 'text/plain' });
    const { id } = await ps.person.documents.upload({ body: { file } });
    const document = { id, title: 'Invoice', extension: 'txt', folderId: null, tagIds: [] };

    const props = sectionProps({ env: ps, point: 'tab', role: 'viewer', document });

    expect(props.document).toEqual(document);
    expect(await props.call('history', null)).toEqual({
      ok: true,
      answer: { where: 'document', documentId: id },
    });
  });
});

describe('sectionProps for a settings section', () => {
  it('gives no document, an Admin looking when no role is given, and runs its settings calls for real', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });

    const props = sectionProps({ env: ps, point: 'settings' });

    expect('document' in props).toBe(false);
    expect(props.person.role).toBe('admin');
    expect(await props.call('rules', null)).toEqual({
      ok: true,
      answer: { where: 'settings', role: 'admin' },
    });
  });

  it('refuses a document call without sending it, as the settings page does', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const props = sectionProps({ env: ps, point: 'settings', role: 'owner' });

    const refused = await props.call('history', null);

    expect(refused).toEqual({
      ok: false,
      code: 'not_allowed',
      message: 'Only My plugin’s settings calls run here.',
    });
    expect(ps.apiCalls).toEqual([]);
    expect(props.recorded.calls).toEqual([{ name: 'history', input: null }]);
  });

  it('knows the settings calls from the manifest without env, and gives set answers', async () => {
    const props = sectionProps({
      point: 'settings',
      manifest,
      calls: { rules: { answer: { on: true } }, history: { answer: [] } },
    });

    expect(await props.call('rules', null)).toEqual({ ok: true, answer: { on: true } });
    expect(await props.call('history', null)).toMatchObject({ ok: false, code: 'not_allowed' });
  });

  it('a Member’s settings call is refused as the real api refuses it', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const props = sectionProps({ env: ps, point: 'settings', role: 'member' });

    expect(await props.call('rules', null)).toMatchObject({ ok: false, code: 'not_allowed' });
  });

  it('fails at once when given a document', () => {
    const document = { id: 'x', title: 'x', extension: 'txt', folderId: null, tagIds: [] };

    expect(() => sectionProps({ point: 'settings', ...({ document } as object) } as never)).toThrow(
      'A settings section is drawn on no document: leave out `document`.',
    );
  });
});
