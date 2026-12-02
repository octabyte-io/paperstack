// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import createClient from 'openapi-fetch';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin } from '@/plugin-list';
import { PluginPageOn } from '@/testing/plugin-page-on';

// The plugin's page in Settings → Plugins lists what it "Adds to PaperStack" (ADR 0101, ADR 0111):
// each entry at all eight points, where it sits and who sees it (role and level on the document),
// read from its manifest, whether it is on or off.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(Response.json({}, { status: 500 })),
    }),
}));

afterEach(cleanup);

const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };

const greeter: Plugin = {
  name: 'greeter',
  displayName: 'Greeter',
  description: null,
  version: '1.0.0',
  paperstack: '*',
  scopes: [],
  events: [],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  settingsSection: null,
  adds: [
    {
      point: 'document.toolbar',
      key: 'say-hi',
      label: 'Say hi',
      seenFrom: 'viewer',
      level: 'view',
    },
    {
      point: 'document.actions',
      key: 'stamp',
      label: 'Stamp it',
      seenFrom: 'member',
      level: 'edit',
    },
    {
      point: 'document.actions',
      key: 'inspect',
      label: 'Inspect it',
      seenFrom: 'admin',
      level: 'edit',
    },
    {
      point: 'document.sections',
      key: 'greeting',
      label: 'Greeting',
      seenFrom: 'viewer',
      level: 'view',
    },
    { point: 'document.tabs', key: 'history', label: 'History', seenFrom: 'viewer', level: 'view' },
    {
      point: 'document.facts',
      key: 'greeted',
      label: 'Greeted',
      seenFrom: 'viewer',
      level: 'view',
    },
    {
      point: 'document.list.actions',
      key: 'greet-many',
      label: 'Greet them',
      seenFrom: 'viewer',
      level: 'download',
    },
    {
      point: 'document.row-menu',
      key: 'stamp-row',
      label: 'Stamp this',
      seenFrom: 'member',
      level: 'edit',
    },
    { point: 'settings.sections', key: 'rules', label: 'Rules', seenFrom: 'admin', level: null },
  ],
  state: 'installed',
  runs: false,
  installed: {
    version: '1.0.0',
    enabled: false,
    installedAt: '2026-10-21T09:00:00.000Z',
    installedBy: ann,
    switchedAt: null,
    switchedBy: null,
    approvedScopes: [],
    approvedAt: null,
    approvedBy: null,
    missingSettings: [],
  },
  problems: [],
};

const addsList = () => screen.queryByRole('region', { name: 'Adds to PaperStack' });

/** Each listed entry, as the words it shows in order that are among `words`. */
const rows = (region: HTMLElement, words: readonly string[]) =>
  within(region)
    .getAllByRole('listitem')
    .map((item) =>
      words.filter((word) => within(item).queryByText(word, { exact: true }) !== null),
    );

const words = [
  'Say hi',
  'Stamp it',
  'Inspect it',
  'Greeting',
  'History',
  'Greeted',
  'Greet them',
  'Stamp this',
  'Rules',
  'Document toolbar',
  'Document actions menu',
  'Document details panel',
  'Document details tab',
  'Document facts',
  'Documents list selection bar',
  'Documents list row menu',
  'Its page in Settings → Plugins',
  'Everyone, with View on the document',
  'Everyone, with Download on the document',
  'Members and up, with Edit on the document',
  'Owner and Admins, with Edit on the document',
  'Owner and Admins',
];

describe('the "Adds to PaperStack" list on a plugin’s page', () => {
  it('lists each entry at all eight points with where it sits and who sees it, worked out from its call or needs', () => {
    render(<PluginPageOn plugin={greeter} mayRunCommands={false} />);

    const region = addsList();
    expect(region).not.toBeNull();
    expect(rows(region ?? document.body, words)).toEqual([
      ['Say hi', 'Document toolbar', 'Everyone, with View on the document'],
      ['Stamp it', 'Document actions menu', 'Members and up, with Edit on the document'],
      ['Inspect it', 'Document actions menu', 'Owner and Admins, with Edit on the document'],
      ['Greeting', 'Document details panel', 'Everyone, with View on the document'],
      ['History', 'Document details tab', 'Everyone, with View on the document'],
      ['Greeted', 'Document facts', 'Everyone, with View on the document'],
      ['Greet them', 'Documents list selection bar', 'Everyone, with Download on the document'],
      ['Stamp this', 'Documents list row menu', 'Members and up, with Edit on the document'],
      ['Rules', 'Its page in Settings → Plugins', 'Owner and Admins'],
    ]);
  });

  it('says it is never shown on limited documents', () => {
    render(<PluginPageOn plugin={greeter} mayRunCommands={false} />);

    expect(
      within(addsList() ?? document.body).getByText('Not shown on limited documents'),
    ).toBeDefined();
  });

  it('shows the list while the plugin is on too', () => {
    const on: Plugin = {
      ...greeter,
      state: 'enabled',
      installed: greeter.installed && { ...greeter.installed, enabled: true },
    };
    render(<PluginPageOn plugin={on} mayRunCommands={false} />);

    expect(addsList()).not.toBeNull();
  });

  it('shows no list for a plugin that adds nothing', () => {
    render(<PluginPageOn plugin={{ ...greeter, adds: [] }} mayRunCommands={false} />);

    expect(addsList()).toBeNull();
    expect(screen.queryByText('Not shown on limited documents')).toBeNull();
  });

  it('shows no list for a plugin that isn’t installed', () => {
    render(
      <PluginPageOn
        plugin={{ ...greeter, state: 'available', installed: null }}
        mayRunCommands={false}
      />,
    );

    expect(addsList()).toBeNull();
  });
});
