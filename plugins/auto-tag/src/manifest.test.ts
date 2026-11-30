import { readFileSync } from 'node:fs';

import { checkManifest, paperstackFit } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

import { fileGroups } from './file-types.js';
import autoTag from './index.js';

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8')) as unknown;

const manifestFile = new URL('../manifest.json', import.meta.url);
const manifest = readJson(manifestFile) as { $schema: string; paperstack: string };

describe("auto-tag's manifest", () => {
  it("points its $schema at the SDK's local copy of the manifest schema, and passes it", () => {
    expect(manifest.$schema).toBe(
      './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
    );
    const schema = readJson(new URL(manifest.$schema, manifestFile)) as object;

    expect(new Ajv({ strict: true }).validate(schema, manifest)).toBe(true);
  });

  it('passes the manifest check PaperStack reads it with, asking for two scopes and three events', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        name: 'auto-tag',
        displayName: 'Auto-tag by file type',
        scopes: ['documents:write', 'tags:write'],
        events: ['document.created', 'version.created', 'document.deleted'],
      },
    });
  });

  it('lists its six settings: the on/off toggle, then a tag name for each group', () => {
    const tagName = (key: string, label: string, groupLabel: string) => ({
      key,
      type: 'text',
      label,
      help: `The tag new ${groupLabel} files get. Tags already given keep their name.`,
      default: groupLabel,
      maxLength: 50,
    });

    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        settings: [
          {
            key: 'tagByFileType',
            type: 'toggle',
            label: 'Tag new documents by file type',
            default: true,
          },
          tagName('pdfTag', 'PDF tag', 'PDF'),
          tagName('imageTag', 'Image tag', 'Image'),
          tagName('wordTag', 'Word tag', 'Word'),
          tagName('spreadsheetTag', 'Spreadsheet tag', 'Spreadsheet'),
          tagName('textTag', 'Text tag', 'Text'),
        ],
      },
    });
  });

  it('gives each tag name setting its group’s name in code as its default', () => {
    const { settings } = manifest as unknown as { settings: { key: string; default: unknown }[] };
    const defaults = Object.fromEntries(settings.map((setting) => [setting.key, setting.default]));

    for (const [group, { label }] of Object.entries(fileGroups)) {
      expect(defaults[`${group}Tag`]).toBe(label);
    }
  });

  it('handles exactly the events it lists', () => {
    expect(Object.keys(autoTag.events ?? {})).toEqual([
      'document.created',
      'version.created',
      'document.deleted',
    ]);
  });

  it('lists its document calls and its two settings calls, each with code', () => {
    const settings = { where: 'settings', needs: 'plugins.manage' };

    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        calls: [
          { key: 'retag', label: 'Re-tag', kind: 'change', needs: 'documents.edit' },
          { key: 'reason', label: 'Why it was tagged', kind: 'read', needs: 'documents.view' },
          { key: 'history', label: 'Auto-tag history', kind: 'read', needs: 'documents.view' },
          { key: 'facts', label: 'Auto-tagged', kind: 'read', needs: 'documents.view' },
          { key: 'rules', label: 'Rule preview', kind: 'read', ...settings },
          { key: 'clear-history', label: 'Clear auto-tag history', kind: 'change', ...settings },
        ],
      },
    });
    expect(Object.keys(autoTag.calls ?? {})).toEqual([
      'retag',
      'reason',
      'history',
      'facts',
      'rules',
      'clear-history',
    ]);
  });

  it('has one job, read "Tag by file type" in its runs, which its command and list action start', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        jobs: [{ key: 'tag-existing', label: 'Tag by file type' }],
        commands: [{ key: 'tag-existing', label: 'Tag existing documents', job: 'tag-existing' }],
        ui: { listActions: [{ key: 'retag-many', job: 'tag-existing' }] },
      },
    });
    expect(Object.keys(autoTag.jobs ?? {})).toEqual(['tag-existing']);
  });

  it('shows Re-tag in the toolbar, the actions menu, the row menu and the selection bar, never asking first', () => {
    const retag = { label: 'Re-tag', icon: 'wand-sparkles', call: 'retag' };

    const checked = checkManifest(manifest);

    expect(checked).toMatchObject({
      ok: true,
      manifest: {
        ui: {
          toolbar: [{ key: 'retag', ...retag }],
          actions: [{ key: 'retag-menu', ...retag }],
          rowMenu: [{ key: 'retag-row', ...retag }],
          listActions: [
            { key: 'retag-many', label: 'Re-tag', icon: 'wand-sparkles', needs: 'documents.edit' },
          ],
        },
      },
    });
    const ui = checked.ok ? checked.manifest.ui : undefined;
    const buttons = [
      ...(ui?.toolbar ?? []),
      ...(ui?.actions ?? []),
      ...(ui?.rowMenu ?? []),
      ...(ui?.listActions ?? []),
    ];
    expect(buttons.map(({ confirm }) => confirm)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('adds its history tab, its Auto-tagged fact line and its settings section', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        ui: {
          sections: [{ key: 'reason', title: 'Auto-tag', call: 'reason' }],
          tabs: [{ key: 'history', title: 'Auto-tag history', call: 'history' }],
          facts: [{ key: 'tagged', label: 'Auto-tagged', call: 'facts' }],
          settingsSections: [{ key: 'rules', title: 'Auto-tag', call: 'rules' }],
        },
      },
    });
  });

  it('fits the PaperStack it sits in', () => {
    const { version } = readJson(new URL('../../../package.json', import.meta.url)) as {
      version: string;
    };

    expect(paperstackFit(manifest.paperstack, version)).toEqual({ fits: true });
  });
});
