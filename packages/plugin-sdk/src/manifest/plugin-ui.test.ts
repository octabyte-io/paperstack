import { describe, expect, it } from 'vitest';

import { checkManifest, extensionPoints, pluginIcons } from './index.js';

const autoTag = {
  name: 'auto-tag',
  version: '1.0.0',
  displayName: 'Auto-tag',
  paperstack: '^0.9.0',
  scopes: ['tags:write'],
  events: [],
  calls: [
    { key: 'retag', label: 'Re-tag', kind: 'change' },
    { key: 'reason', label: 'Why it was tagged', kind: 'read' },
  ],
};

const retag = { key: 'retag', label: 'Re-tag', icon: 'tag', call: 'retag' };

/** The problems `checkManifest` finds in a manifest with this `ui` block. */
function problemsOf(ui: unknown): readonly string[] {
  const answer = checkManifest({ ...autoTag, ui });
  return answer.ok ? [] : answer.problems;
}

describe('the manifest’s ui block', () => {
  it('takes a toolbar button, menu items and a section, kept as written', () => {
    const ui = {
      file: 'dist/ui.js',
      css: 'dist/ui.css',
      toolbar: [retag],
      actions: [{ ...retag, key: 'retag-menu', confirm: 'Tag this document again?' }],
      sections: [{ key: 'reason', title: 'Auto-tag', call: 'reason' }],
    };

    expect(checkManifest({ ...autoTag, ui })).toMatchObject({ ok: true, manifest: { ui } });
  });

  it('takes buttons with no file, and a section with no call', () => {
    expect(problemsOf({ toolbar: [{ ...retag, call: 'reason' }] })).toEqual([]);
    expect(problemsOf({ file: 'dist/ui.js', sections: [{ key: 'reason', title: 'Why' }] })).toEqual(
      [],
    );
  });

  it('refuses more than 1 toolbar button, 5 menu items or 1 section', () => {
    const items = (list: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...retag, key: `${list}-${String(index)}` }));

    expect(
      problemsOf({
        file: 'dist/ui.js',
        toolbar: items('toolbar', 2),
        actions: items('actions', 6),
        sections: [
          { key: 'one', title: 'One' },
          { key: 'two', title: 'Two' },
        ],
      }),
    ).toEqual([
      'Auto-tag asks for 2 toolbar buttons; at most 1 is allowed',
      'Auto-tag asks for 6 actions-menu items; at most 5 are allowed',
      'Auto-tag asks for 2 document page sections; at most 1 is allowed',
    ]);
  });

  it('refuses an icon PaperStack doesn’t know', () => {
    expect(problemsOf({ toolbar: [{ ...retag, icon: 'tag-sparkle' }] })).toEqual([
      '"ui" toolbar `retag`: "icon" must be one of the icons PaperStack knows, such as tag',
    ]);
  });

  it('refuses a section naming a change call, and an entry naming a call that isn’t listed', () => {
    expect(
      problemsOf({
        file: 'dist/ui.js',
        actions: [{ ...retag, call: 'tidy' }],
        sections: [{ key: 'reason', title: 'Auto-tag', call: 'retag' }],
      }),
    ).toEqual([
      '"ui" actions `retag`: "call" names "tidy", which is not one of the plugin’s calls',
      '"ui" sections `reason`: a document page section may only name a read call, and "retag" is a change call',
    ]);
  });

  it('refuses labels and titles over 40 characters', () => {
    expect(
      problemsOf({
        file: 'dist/ui.js',
        toolbar: [{ ...retag, label: 'a'.repeat(41) }],
        sections: [{ key: 'reason', title: 'a'.repeat(41) }],
      }),
    ).toEqual([
      '"ui" toolbar `retag`: "label" must be 1 to 40 characters',
      '"ui" sections `reason`: "title" must be 1 to 40 characters',
    ]);
  });

  it('refuses an unknown point, an unknown property and a key used twice', () => {
    expect(
      problemsOf({
        toolbar: [{ ...retag, color: 'red' }],
        actions: [retag],
        widgets: [],
      }),
    ).toEqual([
      '"ui" toolbar `retag`: "color" is not a property of an entry',
      '"ui": "widgets" is not a property of the ui block',
      '"ui" actions `retag`: "key" is used by an earlier entry',
    ]);
  });

  it('needs the file when there is a section', () => {
    expect(problemsOf({ sections: [{ key: 'reason', title: 'Auto-tag' }] })).toEqual([
      '"ui": "file" is needed when there is a document page section, a tab or a settings section',
    ]);
  });

  it('refuses a ui block that is no object', () => {
    expect(problemsOf([retag])).toEqual(['"ui" must be an object']);
  });

  it('lists each point name, marked as a button, fact or section point', () => {
    expect(extensionPoints).toEqual({
      'document.toolbar': { list: 'toolbar', kind: 'button', most: 1 },
      'document.actions': { list: 'actions', kind: 'button', most: 5 },
      'document.sections': { list: 'sections', kind: 'section', most: 1 },
      'document.tabs': { list: 'tabs', kind: 'section', most: 1 },
      'document.facts': { list: 'facts', kind: 'fact', most: 3 },
      'document.list.actions': { list: 'listActions', kind: 'button', most: 2 },
      'document.row-menu': { list: 'rowMenu', kind: 'button', most: 3 },
      'settings.sections': { list: 'settingsSections', kind: 'section', most: 1 },
    });
    expect(pluginIcons).toContain('hand');
  });
});
