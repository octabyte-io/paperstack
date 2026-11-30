// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components, paths } from '@/lib/api/schema.gen';
import { PluginDataLine } from './plugin-data-line';

type PluginDataSize = components['schemas']['PluginDataSize'];

/** What the fake api answers (once `release` is called), and the addresses it was asked for. */
const api = vi.hoisted(
  (): { answer: { status: number; body: unknown }; asked: string[]; release: () => void } => ({
    answer: { status: 200, body: {} },
    asked: [],
    release: () => {
      // Nothing waits for an answer yet.
    },
  }),
);

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        api.asked.push(new URL(request.url).pathname);
        await new Promise<void>((resolve) => {
          api.release = resolve;
        });
        return Response.json(api.answer.body, { status: api.answer.status });
      },
    }),
}));

const autoTag: PluginDataSize = {
  hasTables: true,
  records: 12_481,
  sizeMb: 2.11,
  tables: [
    { name: 'run_state', label: 'Run state', records: 1, sizeMb: 0.01 },
    { name: 'tagged_documents', label: 'Tagged documents', records: 12_480, sizeMb: 2.1 },
  ],
};

beforeEach(() => {
  api.asked = [];
});

afterEach(cleanup);

/** Shows the line for plugin `name` with the api answering `body`, and lets the answer through. */
async function shown(body: PluginDataSize, name = 'auto-tag') {
  api.answer = { status: 200, body };
  render(<PluginDataLine name={name} />);
  expect(await screen.findByText('Counting…')).toBeTruthy();
  api.release();
  await screen.findByTestId('plugin-data');
}

describe('the "Data it keeps" line', () => {
  it('says “Counting…” while the count loads, asking for this plugin’s data', async () => {
    api.answer = { status: 200, body: autoTag };
    render(<PluginDataLine name="auto-tag" />);

    expect(await screen.findByText('Counting…')).toBeTruthy();
    expect(api.asked).toEqual(['/api/v1/plugins/auto-tag/data']);
    api.release();
    expect(await screen.findByText(/12,481 records/)).toBeTruthy();
    expect(screen.queryByText('Counting…')).toBeNull();
  });

  it('shows the total records and the size in MB when the size is given', async () => {
    await shown(autoTag);

    expect(screen.getByTestId('plugin-data').textContent).toContain('12,481 records · 2.1 MB');
  });

  it('shows only the records when no size is given, saying why when the lines are opened', async () => {
    await shown({
      ...autoTag,
      sizeMb: null,
      tables: autoTag.tables.map((table) => ({ ...table, sizeMb: null })),
    });

    expect(screen.getByTestId('plugin-data').textContent).toContain('12,481 records');
    expect(screen.queryByText(/MB/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /What’s counted/ }));
    expect(screen.getByText(/Size isn’t shown on PaperStack Cloud/)).toBeTruthy();
    expect(screen.queryByText(/MB/)).toBeNull();
  });

  it('keeps the per-table lines behind “What’s counted”', async () => {
    await shown(autoTag);
    const link = screen.getByRole('button', { name: /What’s counted/ });

    expect(link.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Tagged documents')).toBeNull();
    await userEvent.click(link);

    expect(link.getAttribute('aria-expanded')).toBe('true');
    const lines = screen.getAllByRole('listitem').map((line) => line.textContent);
    expect(lines).toEqual(['Run state1 · under 0.1 MB', 'Tagged documents12,480 · 2.1 MB']);
    expect(screen.queryByText(/Size isn’t shown/)).toBeNull();
  });

  it('says “None, this plugin keeps no data” for a plugin with no tables', async () => {
    await shown({ hasTables: false, records: 0, sizeMb: null, tables: [] }, 'hello');

    expect(screen.getByTestId('plugin-data').textContent).toBe('None, this plugin keeps no data');
    expect(screen.queryByRole('button', { name: /What’s counted/ })).toBeNull();
  });

  it('says “No records yet” for a plugin whose tables are empty', async () => {
    await shown({
      hasTables: true,
      records: 0,
      sizeMb: 0.03,
      tables: [{ name: 'notes', label: 'Notes', records: 0, sizeMb: 0.03 }],
    });

    expect(screen.getByTestId('plugin-data').textContent).toBe('No records yet');
  });

  it('says one record, not one records', async () => {
    await shown({
      hasTables: true,
      records: 1,
      sizeMb: 0.03,
      tables: [{ name: 'notes', label: 'Notes', records: 1, sizeMb: 0.03 }],
    });

    expect(screen.getByTestId('plugin-data').textContent).toContain('1 record · under 0.1 MB');
  });

  it('says so when the count can’t be had', async () => {
    api.answer = { status: 500, body: { code: 'internal_error' } };
    render(<PluginDataLine name="auto-tag" />);
    await screen.findByText('Counting…');
    api.release();

    expect(await screen.findByText('Couldn’t count it just now')).toBeTruthy();
  });
});
