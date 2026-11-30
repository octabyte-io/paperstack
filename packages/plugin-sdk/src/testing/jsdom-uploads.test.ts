// @vitest-environment jsdom
// A screen test runs in Vitest's jsdom environment, whose File, Blob, FormData and TextEncoder are
// jsdom's own: uploads made there still reach the test environment whole, with their name, bytes
// and fields.
import { describe, expect, it } from 'vitest';

import { definePlugin } from '../index.js';
import { createTestEnvironment, sectionProps } from './index.js';

const manifest = {
  name: 'my-plugin',
  version: '1.2.0',
  displayName: 'My plugin',
  paperstack: '^1.0.0',
  scopes: ['documents:write'],
  events: [],
};

const plugin = definePlugin({});

const text = (name: string, content: string) => new File([content], name, { type: 'text/plain' });

describe('uploads under jsdom', () => {
  it('keeps an uploaded file’s name, type and bytes', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });

    const { id } = await ps.person.documents.upload({ body: { file: text('Notes.txt', 'Call') } });
    const download = await ps.person.documents.download({ path: { id } });

    expect(download).toMatchObject({ fileName: 'Notes.txt', contentType: 'text/plain' });
    expect(await new Response(download.body).text()).toBe('Call');
  });

  it('keeps a new version’s change note beside its file', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const { id } = await ps.person.documents.upload({ body: { file: text('Plan.txt', 'one') } });

    await ps.person.versions.add({
      path: { id },
      body: { changeNote: 'Signed', file: text('Plan 2.txt', 'two') },
    });
    const versions = (await ps.person.versions.list({ path: { id } })).items;

    expect(versions.map(({ changeNote }) => changeNote)).toContain('Signed');
  });

  it('lets a section’s api upload as the person looking', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const props = sectionProps({ env: ps, role: 'member', person: { name: 'Max Mill' } });

    const { id } = await props.api.documents.upload({ body: { file: text('Receipt.txt', 'x') } });
    const uploaded = await ps.person.documents.get({ path: { id } });

    expect(uploaded).toMatchObject({ fileName: 'Receipt.txt', createdBy: { name: 'Max Mill' } });
  });
});
