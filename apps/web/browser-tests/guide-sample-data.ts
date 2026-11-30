// The User guide pictures' sample data (`pnpm guide-shots`): the dental practice "Northwind Dental",
// run by Sara as Owner, with the same folders, documents, tags and teammates on every run, made
// once through the api on the fresh install. Fixed names and sizes, so every list looks the same.
import { type APIRequestContext, expect, request } from '@playwright/test';
import { letterPdf } from '@paperstack/config/test-files';
import { addTags, answer, type Named } from './api';

/** The Owner made at setup, whom every picture is taken as. */
export const sara = {
  organizationName: 'Northwind Dental',
  ownerName: 'Sara Ahmed',
  email: 'sara@northwind-dental.example',
  password: 'violet harbour kettles hum 4 lanterns',
};

/** A sample document: its file name, its size in bytes and its tags, uploaded in this order. */
interface SampleDocument {
  file: string;
  bytes: number;
  tags?: string[];
}

/** The folders at the top, each with its documents, oldest first; `''` is Documents itself. */
const folders: Record<string, SampleDocument[]> = {
  Contracts: [
    { file: 'Lease 2026.pdf', bytes: 512_000, tags: ['contract'] },
    { file: 'Cleaning contract.pdf', bytes: 128_000, tags: ['contract'] },
  ],
  Staff: [{ file: 'Holiday plan 2026.pdf', bytes: 47_000 }],
  Invoices: [
    { file: 'Water bill March.pdf', bytes: 41_000, tags: ['invoice', 'paid'] },
    { file: 'Electricity bill March.pdf', bytes: 54_000, tags: ['invoice', 'paid'] },
    { file: 'Lab invoice 0412.pdf', bytes: 96_000, tags: ['invoice'] },
    { file: 'Dental supplies March.pdf', bytes: 182_000, tags: ['invoice'] },
  ],
  '': [
    { file: 'Opening hours.pdf', bytes: 38_000 },
    { file: 'Price list 2026.pdf', bytes: 64_000 },
  ],
};

/** A document moved to the trash, so the Trash page has something in it. */
const trashed: SampleDocument = { file: 'Old price list.pdf', bytes: 61_000 };

const tagColors: Record<string, string> = { contract: 'purple', invoice: 'blue', paid: 'green' };

/** Teammates who joined through an invite, and one invite still open. */
const teammates = [
  { name: 'Ali Khan', email: 'ali@northwind-dental.example', role: 'member' },
  { name: 'Maya Lopez', email: 'maya@northwind-dental.example', role: 'admin' },
];
const openInvite = { email: 'jon@northwind-dental.example', role: 'viewer' };

/** The folder whose Who has access panel is pictured, and the teammate named on it. */
export const sharedFolder = { name: 'Invoices', person: 'Ali Khan', level: 'view' };

/** The pictured document, whose details panel is open. */
export const pictured = { title: 'Dental supplies March', folder: 'Invoices' };

/** Uploads `document` into `folderId` (Documents itself when empty) and waits for the worker. */
async function upload(api: APIRequestContext, document: SampleDocument, folderId: string) {
  const title = document.file.replace(/\.pdf$/, '');
  const made = await answer<Named>(
    await api.post(`/api/v1/documents${folderId ? `?folder=${folderId}` : ''}`, {
      multipart: {
        file: {
          name: document.file,
          mimeType: 'application/pdf',
          buffer: letterPdf([sara.organizationName, title], document.bytes),
        },
      },
    }),
  );
  // The worker's thumbnail and file text both done, so the audit log's entries come in one order.
  await expect(async () => {
    const shown = await answer<{ thumbnailPending: boolean }>(
      await api.get(`/api/v1/documents/${made.id}`),
    );
    expect(shown.thumbnailPending).toBe(false);
    const text = await answer<{ state: string }>(
      await api.get(`/api/v1/documents/${made.id}/text`),
    );
    expect(text.state).toBe('read');
  }).toPass({ timeout: 90_000 });
  return made;
}

/** Invites each teammate and has them join; leaves one invite open. Answers their user ids by name. */
async function inviteTeam(api: APIRequestContext, baseURL: string): Promise<Map<string, string>> {
  for (const teammate of teammates) {
    const invite = await answer<{ id: string }>(
      await api.post('/api/v1/invites', { data: { email: teammate.email, role: teammate.role } }),
    );
    const { link } = await answer<{ link: string }>(
      await api.post(`/api/v1/invites/${invite.id}/link`),
    );
    const theirs = await request.newContext({ baseURL });
    await answer(
      await theirs.post('/api/v1/invites/accept', {
        data: { token: new URL(link).hash.slice(1), name: teammate.name, password: sara.password },
      }),
    );
    await theirs.dispose();
  }
  await answer(await api.post('/api/v1/invites', { data: openInvite }));
  const { items } = await answer<{ items: { userId: string; name: string }[] }>(
    await api.get('/api/v1/memberships'),
  );
  return new Map(items.map((each) => [each.name, each.userId]));
}

/** Makes the sample data as Sara (signed in on `api`), on an install that has none yet. */
export async function makeSampleData(api: APIRequestContext, baseURL: string): Promise<void> {
  const tags = new Map<string, string>();
  for (const [name, color] of Object.entries(tagColors)) {
    tags.set(
      name,
      (await answer<Named>(await api.post('/api/v1/tags', { data: { name, color } }))).id,
    );
  }
  const userIds = await inviteTeam(api, baseURL);
  const old = await upload(api, trashed, '');
  expect((await api.delete(`/api/v1/documents/${old.id}`)).status()).toBe(204);
  for (const [name, documents] of Object.entries(folders)) {
    const folderId = name
      ? (await answer<Named>(await api.post('/api/v1/folders', { data: { name, parentId: null } })))
          .id
      : '';
    if (name === sharedFolder.name) {
      const userId = userIds.get(sharedFolder.person) ?? '';
      await answer(
        await api.put(`/api/v1/folders/${folderId}/access/people/${userId}`, {
          data: { level: sharedFolder.level },
        }),
      );
    }
    for (const document of documents) {
      const made = await upload(api, document, folderId);
      const tagIds = (document.tags ?? []).map((tag) => tags.get(tag) ?? '');
      if (tagIds.length > 0) await addTags(api, [made.id], tagIds);
    }
  }
}
