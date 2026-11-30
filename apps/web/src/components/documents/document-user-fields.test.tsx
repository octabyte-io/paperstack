// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentDetails } from '@/components/documents/document-details';
import type { Document } from '@/document-list';
import type { Field } from '@/field-list';
import { folderTree } from '@/folder-tree';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';

/** The fake api: it only lists the organization's fields. */
const api = vi.hoisted(() => ({ fields: [] as Field[] }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) =>
        Promise.resolve(
          new URL(request.url).pathname === '/api/v1/fields'
            ? Response.json({ items: api.fields, nextCursor: null })
            : new Response(null, { status: 500 }),
        ),
    }),
}));

/** A user as documents name them. */
const user = (id: string, name: string, deactivated = false) => ({ id, name, deactivated });

const sara = user('u2', 'Sara Hill');
const reviewer: Field = {
  id: 'f1',
  name: 'Reviewer',
  type: 'user',
  allowMultiple: false,
  documentCount: 0,
};
const approvers: Field = { ...reviewer, id: 'f2', name: 'Approvers', allowMultiple: true };
const vendor: Field = { id: 'f3', name: 'Vendor', type: 'text', documentCount: 0 };

const contract: Document = {
  id: 'd1',
  title: 'Supply contract',
  fileName: 'supply-contract.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [{ fieldId: 'f1', value: [sara] }],
};

/** Seven approvers: Ada, Ben, Cy, Dee, Eli, Fay and Gus. */
const seven = ['Ada', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus'].map((name, index) =>
  user(`a${String(index)}`, `${name} Park`),
);

beforeEach(() => {
  fakeScreenWidth(false);
  api.fields = [reviewer, approvers, vendor];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Opens the details panel on `document` for someone who may (or may not) edit it. */
function openPanel(document: Document, canEdit = true) {
  render(
    <DocumentDetails
      document={document}
      open
      onClose={() => undefined}
      canEdit={canEdit}
      canDownload
      canCreateTags={false}
      onSaved={() => undefined}
      tree={folderTree([])}
      topLevel="delete"
      onMove={() => Promise.resolve(undefined)}
      onFolderMade={() => undefined}
    />,
  );
  return userEvent.setup();
}

/** The Fields card, once the field list has come. */
const fieldsCard = () => screen.findByRole('region', { name: 'Fields' });

/** The chips of the user field named `name`, each as its text. */
function chips(card: HTMLElement, name: string): string[] {
  return within(within(card).getByRole('list', { name }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

describe('user fields in the Fields card', () => {
  it("shows a user field's users as chips with their initials and names", async () => {
    openPanel(contract);

    const card = await fieldsCard();
    expect(chips(card, 'Reviewer')).toEqual(['SHSara Hill']);
  });

  it('greys a deactivated user and marks them "Deactivated"', async () => {
    openPanel({
      ...contract,
      values: [{ fieldId: 'f1', value: [user('u2', 'Sara Hill', true)] }],
    });

    const card = await fieldsCard();
    expect(chips(card, 'Reviewer')).toEqual(['SHSara Hill· Deactivated']);
    expect(within(card).getByText('Sara Hill')).toHaveProperty(
      'className',
      expect.stringContaining('text-ink-3'),
    );
  });

  it('shows up to 5 users of a many-user field, then "+2 more" which shows the rest', async () => {
    const user = openPanel({ ...contract, values: [{ fieldId: 'f2', value: seven }] });

    const card = await fieldsCard();
    const list = within(card).getByRole('list', { name: 'Approvers' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['APAda Park', 'BPBen Park', 'CPCy Park', 'DPDee Park', 'EPEli Park', '+2 more']);
    await user.click(within(list).getByRole('button', { name: '+2 more' }));

    expect(chips(card, 'Approvers')).toEqual(seven.map(({ name }) => `${name[0] ?? ''}P${name}`));
  });

  it('shows a Viewer the chips only, and no empty user field', async () => {
    openPanel(contract, false);

    const card = await fieldsCard();
    expect(
      within(card)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Reviewer']);
    expect(chips(card, 'Reviewer')).toEqual(['SHSara Hill']);
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('is hidden from a Viewer when user fields are empty', async () => {
    openPanel({ ...contract, values: [] }, false);

    await new Promise((resolve) => setTimeout(resolve, 20));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Fields' })).toBeNull();
    });
  });
});
