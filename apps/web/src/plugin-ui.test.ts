import { describe, expect, it } from 'vitest';
import type { Document } from '@/document-list';
import {
  callOutcome,
  pointEntries,
  type PluginUI,
  sectionCallOutcome,
  sectionEntries,
  sectionDocument,
} from '@/plugin-ui';

const sara = { id: 'u1', name: 'Sara Khan', deactivated: false };

/** A document the person holds `level` on, which plugins can see unless told. */
const documentAt = (level: Document['level'], pluginsCanSee = true): Document => ({
  id: 'd1',
  title: 'Invoice',
  fileName: 'Invoice.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: sara,
  updatedAt: '2026-09-10T12:00:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
  level,
  limited: !pluginsCanSee,
  pluginsCanSee,
});

const sayHello = {
  key: 'say-hello',
  label: 'Say hello',
  icon: 'hand',
  call: 'hello',
  kind: 'read',
  confirm: null,
} as const;
const stamp = { ...sayHello, key: 'stamp', label: 'Stamp', call: 'stamp', kind: 'change' } as const;

const hello: PluginUI = {
  name: 'hello',
  displayName: 'Hello',
  version: '1.0.0',
  file: null,
  css: null,
  frame: null,
  toolbar: [sayHello],
  actions: [],
  sections: [],
  tabs: [],
  facts: [],
  listActions: [],
  rowMenu: [],
};
const stamper: PluginUI = { ...hello, name: 'stamper', displayName: 'Stamper', toolbar: [stamp] };

const shown = (plugins: PluginUI[], document: Document, inTrash = false) =>
  pointEntries(plugins, document, 'toolbar', inTrash).map(({ plugin, button }) => [
    plugin.name,
    button.key,
  ]);

describe('which plugin buttons a document shows', () => {
  it('shows a read call’s button from View, and a change call’s from Edit', () => {
    expect(shown([hello, stamper], documentAt('view'))).toEqual([['hello', 'say-hello']]);
    expect(shown([hello, stamper], documentAt('download'))).toEqual([['hello', 'say-hello']]);
    expect(shown([hello, stamper], documentAt('edit'))).toEqual([
      ['hello', 'say-hello'],
      ['stamper', 'stamp'],
    ]);
  });

  it('shows none on a document in the trash, or one plugins can’t see', () => {
    expect(shown([hello, stamper], documentAt('manage'), true)).toEqual([]);
    expect(shown([hello, stamper], documentAt('manage', false))).toEqual([]);
  });
});

describe('what a plugin button’s click comes to', () => {
  it('shows the plugin’s message, or its answer when it is text', () => {
    expect(callOutcome(hello, 200, { answer: { message: 'Hello, Sara!' } })).toEqual({
      kind: 'answered',
      text: 'Hello, Sara!',
    });
    expect(callOutcome(hello, 200, { answer: 'Tagged PDF' })).toEqual({
      kind: 'answered',
      text: 'Tagged PDF',
    });
    expect(callOutcome(hello, 200, { answer: { tagged: true } })).toEqual({
      kind: 'answered',
      text: 'Done',
    });
  });

  it('says the plugin was turned off on a 409', () => {
    expect(
      callOutcome(hello, 409, {
        code: 'plugin_off',
        detail: 'Hello is off. Turn it on to use it.',
      }),
    ).toEqual({ kind: 'off', text: 'Hello was turned off' });
    for (const code of ['plugin_held_off', 'plugin_not_installed'])
      expect(callOutcome(hello, 409, { code, detail: 'x' })).toEqual({
        kind: 'off',
        text: 'Hello was turned off',
      });
  });

  it('shows the api’s words, keeping the entries, on a 409 that isn’t the plugin being off', () => {
    for (const code of ['plugin_needs_settings', 'plugin_doesnt_fit', 'plugin_needs_plugins'])
      expect(callOutcome(hello, 409, { code, detail: `Hello can’t run (${code}).` })).toEqual({
        kind: 'failed',
        text: `Hello can’t run (${code}).`,
      });
  });

  it('words the worker being down, a call taking too long, and the plugin’s own failure', () => {
    expect(callOutcome(hello, 503, { code: 'plugin_unavailable', detail: 'x' })).toEqual({
      kind: 'failed',
      text: 'Hello can’t answer right now, try again',
    });
    expect(callOutcome(hello, 504, { code: 'plugin_call_timed_out', detail: 'x' })).toEqual({
      kind: 'failed',
      text: 'Hello took too long to answer. Try again later.',
    });
    expect(
      callOutcome(hello, 502, { code: 'plugin_call_failed', detail: 'No greeting today.' }),
    ).toEqual({ kind: 'failed', text: 'No greeting today.' });
    expect(callOutcome(hello, 0, undefined)).toEqual({
      kind: 'failed',
      text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

const reason = { key: 'reason', title: 'Auto-tag', call: 'reason', kind: 'read' } as const;
const autoTag: PluginUI = {
  ...hello,
  name: 'auto-tag',
  displayName: 'Auto-tag by file type',
  file: '/api/v1/plugins/auto-tag/ui/abc.js',
  toolbar: [],
  sections: [reason],
};

describe('which plugin sections a document shows', () => {
  const sections = (plugins: PluginUI[], document: Document, inTrash = false) =>
    sectionEntries(plugins, document, inTrash).map(({ plugin, section }) => [
      plugin.name,
      section.key,
    ]);

  it('shows a section from View, as its read call needs', () => {
    expect(sections([hello, autoTag], documentAt('view'))).toEqual([['auto-tag', 'reason']]);
  });

  it('shows the sections of a plugin that shows them in a frame, by the same rules', () => {
    const framed: PluginUI = {
      ...autoTag,
      name: 'word-count',
      file: null,
      frame: '/api/v1/plugins/word-count/ui/abc/frame',
    };

    expect(sections([framed, autoTag], documentAt('view'))).toEqual([
      ['word-count', 'reason'],
      ['auto-tag', 'reason'],
    ]);
  });

  it('shows none on a document in the trash, or one plugins can’t see', () => {
    expect(sections([autoTag], documentAt('manage'), true)).toEqual([]);
    expect(sections([autoTag], documentAt('manage', false))).toEqual([]);
  });
});

describe('what a section is told of its document', () => {
  it('gives its id, name, file type, folder and tags', () => {
    const document = {
      ...documentAt('view'),
      folder: { id: 'f1', name: 'Invoices' },
      tags: [{ id: 't1', name: 'PDF', color: 'red' }],
    } as Document;

    expect(sectionDocument(document)).toEqual({
      id: 'd1',
      title: 'Invoice',
      extension: 'pdf',
      folderId: 'f1',
      tagIds: ['t1'],
    });
    expect(sectionDocument({ ...document, fileName: 'README' }).extension).toBe('');
  });
});

describe('what a section’s call gives back', () => {
  it('gives the answer, or the api’s code and readable message', () => {
    expect(sectionCallOutcome(autoTag, 200, { answer: { tag: 'PDF' } })).toEqual({
      ok: true,
      answer: { tag: 'PDF' },
    });
    expect(
      sectionCallOutcome(autoTag, 502, { code: 'plugin_call_failed', detail: 'No tag today.' }),
    ).toEqual({ ok: false, code: 'plugin_call_failed', message: 'No tag today.' });
    expect(sectionCallOutcome(autoTag, 503, { code: 'plugin_unavailable', detail: 'x' })).toEqual({
      ok: false,
      code: 'plugin_unavailable',
      message: 'Auto-tag by file type can’t answer right now, try again',
    });
    expect(sectionCallOutcome(autoTag, 0, undefined)).toEqual({
      ok: false,
      code: 'plugin_unavailable',
      message: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});
