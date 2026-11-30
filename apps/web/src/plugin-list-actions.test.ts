import { describe, expect, it } from 'vitest';
import type { Document } from '@/document-list';
import { listActionLook } from '@/plugin-list-actions';
import type { PluginUI } from '@/plugin-ui';

const retag = {
  key: 'retag',
  label: 'Re-tag',
  icon: 'tags',
  job: 'tag-by-type',
  needs: 'documents.edit',
  confirm: null,
} as const;

const autoTag: PluginUI = {
  name: 'auto-tag',
  displayName: 'Auto-tag',
  version: '1.0.0',
  file: null,
  css: null,
  frame: null,
  toolbar: [],
  actions: [],
  sections: [],
  tabs: [],
  facts: [],
  listActions: [retag],
  rowMenu: [],
};

/** `count` documents the person may edit and plugins can see (only what the gate reads). */
const editable = (count: number) =>
  Array.from({ length: count }, () => ({ level: 'edit', pluginsCanSee: true }) as Document);

describe('a plugin list action on a big selection', () => {
  it('starts on 1,000 documents', () => {
    expect(listActionLook({ plugin: autoTag, action: retag }, editable(1000))).toEqual({
      shows: 'enabled',
    });
  });

  it('is greyed out past 1,000 documents', () => {
    expect(listActionLook({ plugin: autoTag, action: retag }, editable(1001))).toEqual({
      shows: 'disabled',
      note: 'Select at most 1,000 documents',
    });
  });
});
