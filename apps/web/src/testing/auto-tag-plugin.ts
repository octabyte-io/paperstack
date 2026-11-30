import type { Plugin } from '@/plugin-list';
import type { PersonLooking } from '@/signed-in';

// Test fixtures for settings sections (ADR 0109): Auto-tag as the admin-only plugin read answers
// it, official with its section drawn natively or, as a copy under another name, not official
// with its section drawn in a sandboxed frame; and the Admin looking.

/** Auto-tag's UI file address, which draws its section natively. */
export const fileAddress = '/api/v1/plugins/auto-tag/ui/3f9a1c.js';

const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91', name: 'Ann Lee', deactivated: false };

/** Auto-tag, official, on and running, with its "Auto-tag rules" settings section. */
export const autoTag = (fields: Partial<Plugin> = {}): Plugin => ({
  name: 'auto-tag',
  displayName: 'Auto-tag',
  description: null,
  version: '1.2.0',
  paperstack: '*',
  scopes: [],
  events: [],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'yes',
  settingsSection: {
    key: 'rules',
    title: 'Auto-tag rules',
    call: 'rules',
    settingsCalls: ['rules', 'clear-history'],
    file: fileAddress,
    css: null,
    frame: null,
  },
  adds: [],
  state: 'enabled',
  runs: true,
  installed: {
    version: '1.2.0',
    enabled: true,
    installedAt: '2026-10-12T09:00:00.000Z',
    installedBy: ann,
    switchedAt: '2026-10-12T09:00:00.000Z',
    switchedBy: ann,
    approvedScopes: [],
    approvedAt: null,
    approvedBy: null,
    missingSettings: [],
  },
  problems: [],
  ...fields,
});

/** The frame page address of Tagger, Auto-tag copied under another name. */
export const taggerFrame = '/api/v1/plugins/tagger/ui/7b2e4d/frame';

/**
 * Tagger: Auto-tag copied under another name, so not official, on and running, its "Auto-tag
 * rules" settings section drawn in a sandboxed frame.
 */
export const tagger = (fields: Partial<Plugin> = {}): Plugin =>
  autoTag({
    name: 'tagger',
    displayName: 'Tagger',
    official: 'no',
    settingsSection: {
      key: 'rules',
      title: 'Auto-tag rules',
      call: 'rules',
      settingsCalls: ['rules', 'clear-history'],
      file: null,
      css: null,
      frame: taggerFrame,
    },
    ...fields,
  });

/** What is saved of Auto-tag, installed and on. */
export function savedOnInstall(): NonNullable<Plugin['installed']> {
  const { installed } = autoTag();
  if (!installed) throw new Error('Auto-tag is installed');
  return installed;
}

/** An Admin looking, who may manage plugins. */
export const admin: PersonLooking = {
  id: 'u7',
  name: 'Omar Ali',
  role: 'admin',
  can: ['documents.view', 'plugins.manage'],
};
