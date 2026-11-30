// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, expect, it, vi } from 'vitest';
import { ExportOrganization } from '@/components/exports/export-organization';
import { ExportProvider } from '@/components/exports/export-provider';
import type { ExportPreview } from '@/export-view';
import type { paths } from '@/lib/api/schema.gen';

/** The bodies previews were asked with. */
const api = vi.hoisted(() => ({ previewed: [] as unknown[] }));

const preview: ExportPreview = {
  documentCount: 5000,
  leftOutCount: 0,
  roughSizeBytes: { all: 2_000_000_000, current: 1_000_000_000 },
  refusal: null,
  emailsWhenDone: false,
};

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        if (pathname === '/api/v1/exports/preview') {
          api.previewed.push(await request.json());
          return Response.json(preview);
        }
        return Response.json({ items: [], nextCursor: null });
      },
    }),
}));

afterEach(() => {
  cleanup();
  api.previewed = [];
});

it('opens the Export dialog for the whole organization, titled so and with its preview', async () => {
  const events = userEvent.setup();
  render(
    <ExportProvider mayExport>
      <ExportOrganization />
    </ExportProvider>,
  );

  await events.click(screen.getByRole('button', { name: 'Export whole organization…' }));

  const dialog = within(await screen.findByRole('dialog', { name: 'Export whole organization' }));
  expect(await dialog.findByText('documents go in')).toBeDefined();
  expect(dialog.getByText('5,000')).toBeDefined();
  expect(api.previewed).toEqual([{ scope: 'organization' }]);
  expect(dialog.getByRole('button', { name: 'Start export' })).toHaveProperty('disabled', false);
});

it('shows nothing to someone who may not export', () => {
  render(
    <ExportProvider mayExport={false}>
      <ExportOrganization />
    </ExportProvider>,
  );

  expect(screen.queryByRole('button', { name: 'Export whole organization…' })).toBeNull();
});
