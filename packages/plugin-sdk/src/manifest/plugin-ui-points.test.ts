import { describe, expect, it } from 'vitest';

import { checkManifest } from './index.js';

// The five extension points next to the toolbar, actions and sidebar (ADR 0107): tabs, fact lines,
// list actions, row-menu items and a settings section, checked strictly so that nothing half works
// or quietly vanishes.

const autoTag = {
  name: 'auto-tag',
  version: '1.0.0',
  displayName: 'Auto-tag',
  paperstack: '^0.9.0',
  scopes: ['tags:write'],
  events: [],
  jobs: [{ key: 'tag-existing', label: 'Tag by file type' }],
  calls: [
    { key: 'retag', label: 'Re-tag', kind: 'change' },
    { key: 'history', label: 'History', kind: 'read' },
    { key: 'facts', label: 'Facts', kind: 'read', where: 'document' },
    { key: 'rules', label: 'Rules', kind: 'read', where: 'settings' },
    { key: 'clear-history', label: 'Clear history', kind: 'change', where: 'settings' },
  ],
};

const tab = { key: 'history', title: 'Auto-tag history', call: 'history' };
const fact = { key: 'auto-tagged', label: 'Auto-tagged', call: 'facts' };
const listAction = { key: 'retag-many', label: 'Re-tag', icon: 'tag', job: 'tag-existing' };
const rowItem = { key: 'retag-row', label: 'Re-tag', icon: 'tag', call: 'retag' };
const settingsSection = { key: 'rules', title: 'Auto-tag', call: 'rules' };

const allFive = {
  file: 'dist/ui.js',
  tabs: [tab],
  facts: [fact],
  listActions: [listAction],
  rowMenu: [rowItem],
  settingsSections: [settingsSection],
};

/** The problems `checkManifest` finds in a manifest with this `ui` block (and these fields). */
function problemsOf(ui: unknown, fields: Record<string, unknown> = {}): readonly string[] {
  const answer = checkManifest({ ...autoTag, ...fields, ui });
  return answer.ok ? [] : answer.problems;
}

/** `count` copies of `entry`, each with its own key. */
const many = (entry: object, count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => ({ ...entry, key: `${prefix}-${String(index)}` }));

describe('the five points: tabs, fact lines, list actions, row menu, settings section', () => {
  it('takes all five within their caps, a list action needing documents.edit when left out', () => {
    const answer = checkManifest({ ...autoTag, ui: allFive });

    expect(answer).toMatchObject({
      ok: true,
      manifest: {
        ui: { ...allFive, listActions: [{ ...listAction, needs: 'documents.edit' }] },
      },
    });
  });

  it('marks a call a document call when it says nothing of where', () => {
    const answer = checkManifest({ ...autoTag, ui: allFive });

    expect(answer.ok && answer.manifest.calls?.map(({ key, where }) => [key, where])).toEqual([
      ['retag', 'document'],
      ['history', 'document'],
      ['facts', 'document'],
      ['rules', 'settings'],
      ['clear-history', 'settings'],
    ]);
  });

  it('refuses a call whose where is neither document nor settings', () => {
    expect(
      problemsOf({}, { calls: [{ key: 'rules', label: 'Rules', kind: 'read', where: 'admin' }] }),
    ).toEqual(['Call `rules`: "where" must be "document" or "settings"']);
  });

  it('refuses more than 1 tab, 3 fact lines, 2 list actions, 3 row-menu items or 1 settings section, naming the plugin', () => {
    expect(
      problemsOf({
        file: 'dist/ui.js',
        tabs: many(tab, 2, 'tab'),
        facts: many(fact, 4, 'fact'),
        listActions: many(listAction, 3, 'bulk'),
        rowMenu: many(rowItem, 4, 'row'),
        settingsSections: many(settingsSection, 2, 'settings'),
      }),
    ).toEqual([
      'Auto-tag asks for 2 tabs; at most 1 is allowed',
      'Auto-tag asks for 4 fact lines; at most 3 are allowed',
      'Auto-tag asks for 3 list actions; at most 2 are allowed',
      'Auto-tag asks for 4 row-menu items; at most 3 are allowed',
      'Auto-tag asks for 2 settings sections; at most 1 is allowed',
    ]);
  });

  it('refuses an unknown field on each kind of entry', () => {
    expect(
      problemsOf({
        ...allFive,
        tabs: [{ ...tab, icon: 'tag' }],
        facts: [{ ...fact, confirm: 'Sure?' }],
        listActions: [{ ...listAction, input: { all: true } }],
        rowMenu: [{ ...rowItem, job: 'tag-existing' }],
        settingsSections: [{ ...settingsSection, who: 'admins' }],
      }),
    ).toEqual([
      '"ui" tabs `history`: "icon" is not a property of an entry',
      '"ui" facts `auto-tagged`: "confirm" is not a property of an entry',
      '"ui" listActions `retag-many`: "input" is not a property of an entry',
      '"ui" rowMenu `retag-row`: "job" is not a property of an entry',
      '"ui" settingsSections `rules`: "who" is not a property of an entry',
    ]);
  });

  it('refuses a key used twice anywhere in the ui block', () => {
    expect(
      problemsOf({
        ...allFive,
        toolbar: [{ ...rowItem, key: 'history' }],
        rowMenu: [{ ...rowItem, key: 'auto-tagged' }],
      }),
    ).toEqual([
      '"ui" tabs `history`: "key" is used by an earlier entry',
      '"ui" rowMenu `auto-tagged`: "key" is used by an earlier entry',
    ]);
  });

  it('refuses keys that break the job-key rules', () => {
    expect(problemsOf({ ...allFive, facts: [{ ...fact, key: 'Auto_Tagged' }] })).toEqual([
      '"ui" facts `Auto_Tagged`: "key" must be 1 to 40 lowercase letters, digits and single dashes, starting with a letter',
    ]);
  });

  it('refuses labels and titles over 40 characters, and an unknown icon', () => {
    const long = 'a'.repeat(41);

    expect(
      problemsOf({
        ...allFive,
        tabs: [{ ...tab, title: long }],
        facts: [{ ...fact, label: long }],
        listActions: [{ ...listAction, label: long, icon: 'tag-sparkle' }],
        rowMenu: [{ ...rowItem, icon: 'tag-sparkle' }],
        settingsSections: [{ ...settingsSection, title: long }],
      }),
    ).toEqual([
      '"ui" tabs `history`: "title" must be 1 to 40 characters',
      '"ui" facts `auto-tagged`: "label" must be 1 to 40 characters',
      '"ui" listActions `retag-many`: "label" must be 1 to 40 characters',
      '"ui" listActions `retag-many`: "icon" must be one of the icons PaperStack knows, such as tag',
      '"ui" rowMenu `retag-row`: "icon" must be one of the icons PaperStack knows, such as tag',
      '"ui" settingsSections `rules`: "title" must be 1 to 40 characters',
    ]);
  });

  it('refuses a fact line with no call, and a list action with no job or an unknown needs', () => {
    expect(
      problemsOf({
        facts: [{ key: 'auto-tagged', label: 'Auto-tagged' }],
        listActions: [{ key: 'retag-many', label: 'Re-tag', icon: 'tag', needs: 'tags.destroy' }],
      }),
    ).toEqual([
      '"ui" facts `auto-tagged`: "call" is missing',
      '"ui" listActions `retag-many`: "job" is missing',
      '"ui" listActions `retag-many`: "needs" must be one PaperStack action, such as documents.edit',
    ]);
  });

  it('keeps the action a list action needs', () => {
    const ui = { listActions: [{ ...listAction, needs: 'tags.manage', confirm: 'Re-tag them?' }] };

    expect(checkManifest({ ...autoTag, ui })).toMatchObject({ ok: true, manifest: { ui } });
  });

  it('refuses a list action naming a missing job and a row-menu item naming a missing call', () => {
    expect(
      problemsOf({
        listActions: [{ ...listAction, job: 'tag-all' }],
        rowMenu: [{ ...rowItem, call: 'tidy' }],
      }),
    ).toEqual([
      '"ui" listActions `retag-many`: "job" names "tag-all", which is not one of the plugin’s jobs',
      '"ui" rowMenu `retag-row`: "call" names "tidy", which is not one of the plugin’s calls',
    ]);
  });

  it('refuses a tab or a fact line naming a change call', () => {
    expect(
      problemsOf({
        file: 'dist/ui.js',
        tabs: [{ ...tab, call: 'retag' }],
        facts: [{ ...fact, call: 'retag' }],
      }),
    ).toEqual([
      '"ui" tabs `history`: a tab may only name a read call, and "retag" is a change call',
      '"ui" facts `auto-tagged`: a fact line may only name a read call, and "retag" is a change call',
    ]);
  });

  it('refuses a settings section naming a document call', () => {
    expect(
      problemsOf({
        file: 'dist/ui.js',
        settingsSections: [{ ...settingsSection, call: 'history' }],
      }),
    ).toEqual([
      '"ui" settingsSections `rules`: a settings section may only name a settings call, and "history" is a document call',
    ]);
  });

  it('refuses a document point naming a settings call', () => {
    expect(
      problemsOf({
        file: 'dist/ui.js',
        toolbar: [{ ...rowItem, key: 'clear', call: 'clear-history' }],
        sections: [{ key: 'reason', title: 'Auto-tag', call: 'rules' }],
        tabs: [{ ...tab, call: 'rules' }],
        facts: [{ ...fact, call: 'rules' }],
        rowMenu: [{ ...rowItem, call: 'clear-history' }],
      }),
    ).toEqual([
      '"ui" toolbar `clear`: a toolbar button may only name a document call, and "clear-history" is a settings call',
      '"ui" sections `reason`: a document page section may only name a document call, and "rules" is a settings call',
      '"ui" tabs `history`: a tab may only name a document call, and "rules" is a settings call',
      '"ui" facts `auto-tagged`: a fact line may only name a document call, and "rules" is a settings call',
      '"ui" rowMenu `retag-row`: a row-menu item may only name a document call, and "clear-history" is a settings call',
    ]);
  });

  it('needs the file for a tab or a settings section, and not for facts, list actions and row-menu items', () => {
    const fileNeeded =
      '"ui": "file" is needed when there is a document page section, a tab or a settings section';

    expect(problemsOf({ tabs: [tab] })).toEqual([fileNeeded]);
    expect(problemsOf({ settingsSections: [settingsSection] })).toEqual([fileNeeded]);
    expect(problemsOf({ facts: [fact], listActions: [listAction], rowMenu: [rowItem] })).toEqual(
      [],
    );
  });

  it('names the plugin by its shown name in a cap problem, or as the plugin without one', () => {
    expect(problemsOf({ rowMenu: many(rowItem, 4, 'row') }, { displayName: 'Re-tagger' })).toEqual([
      'Re-tagger asks for 4 row-menu items; at most 3 are allowed',
    ]);
    expect(problemsOf({ rowMenu: many(rowItem, 4, 'row') }, { displayName: 7 })).toEqual([
      '"displayName" must be text that is not empty',
      'The plugin asks for 4 row-menu items; at most 3 are allowed',
    ]);
  });
});
