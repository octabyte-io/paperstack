// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Plugin } from '@/plugin-list';
import { PluginTable } from './plugin-table';

const plugin = (name: string, displayName: string, official: Plugin['official']): Plugin => ({
  name,
  displayName,
  description: null,
  version: '1.0.0',
  paperstack: '>=0.2.0 <1.0.0',
  scopes: [],
  events: [],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official,
  adds: [],
  settingsSection: null,
  state: 'available',
  runs: false,
  installed: null,
  problems: [],
});

const hello = plugin('hello', 'Hello', 'yes');
const autoTag = plugin('auto-tag', 'Auto-tag by file type', 'not_the_official_copy');
const greeter = plugin('greeter', 'Greeter', 'no');

afterEach(cleanup);

const rowOf = (name: string) =>
  screen.getAllByRole('row').find((row) => row.textContent.includes(name)) ?? document.body;

const panel = () => screen.getByRole('dialog', { name: /^Details for/ });

describe('official plugins on Settings → Plugins', () => {
  it.each([
    ['Hello', 'Official'],
    ['Auto-tag by file type', 'Not the official copy'],
  ])('marks the row of %s “%s”', (name, badge) => {
    render(<PluginTable mayRunCommands plugins={[hello, autoTag, greeter]} onStep={vi.fn()} />);

    expect(within(rowOf(name)).getByText(badge)).toBeDefined();
  });

  it('marks a plugin that is not official with neither', () => {
    render(<PluginTable mayRunCommands plugins={[hello, autoTag, greeter]} onStep={vi.fn()} />);

    expect(within(rowOf('Greeter')).queryByText('Official')).toBeNull();
    expect(within(rowOf('Greeter')).queryByText('Not the official copy')).toBeNull();
  });

  it('shows the Official badge on an official plugin’s page', async () => {
    const user = userEvent.setup();
    render(<PluginTable mayRunCommands plugins={[hello, autoTag, greeter]} onStep={vi.fn()} />);

    await user.click(rowOf('Hello'));

    expect(within(panel()).getByText('Official')).toBeDefined();
  });

  it.each([
    ['Hello', 'Official'],
    ['Auto-tag by file type', 'Not the official copy'],
    ['Greeter', undefined],
  ])('carries no note on the page of %s that its buttons are not shown', async (name, badge) => {
    const user = userEvent.setup();
    render(<PluginTable mayRunCommands plugins={[hello, autoTag, greeter]} onStep={vi.fn()} />);

    await user.click(rowOf(name));

    // Buttons show for every plugin (PaperStack draws them), so no plugin says otherwise.
    expect(within(panel()).queryByText(/aren’t shown/u)).toBeNull();
    expect(within(panel()).queryByText('Not shown on documents yet')).toBeNull();
    if (badge) expect(within(panel()).getByText(badge)).toBeDefined();
    else expect(within(panel()).queryByText('Official')).toBeNull();
  });
});
