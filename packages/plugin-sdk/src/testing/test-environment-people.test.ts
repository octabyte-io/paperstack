import { PaperStackError, type PaperStackEvent } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin } from '../index.js';
import { createTestEnvironment } from './index.js';

/** A plugin that hears every document event a plugin can list, and keeps each one. */
function listeningPlugin() {
  const heard: PaperStackEvent[] = [];
  const keep = (event: PaperStackEvent) => {
    heard.push(event);
    return Promise.resolve();
  };
  const events = [
    'document.created',
    'document.updated',
    'document.moved',
    'document.tagged',
    'document.trashed',
    'document.restored',
    'document.deleted',
    'document.access_changed',
    'version.created',
    'folder.created',
    'folder.access_changed',
  ] as const;
  const plugin = definePlugin({
    events: Object.fromEntries(events.map((name) => [name, keep])),
  });
  const manifest = {
    name: 'listener',
    version: '1.0.0',
    displayName: 'Listener',
    paperstack: '^1.0.0',
    scopes: ['documents:read'],
    events,
  };
  return { plugin, manifest, heard };
}

const text = (name: string, words = `${name} ${crypto.randomUUID()}`) =>
  new File([words], name, { type: 'text/plain' });

describe('more people in the test environment', () => {
  it('adds a Viewer whose calls are allowed and refused as the real api’s are', async () => {
    const { plugin, manifest } = listeningPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const { id } = await ps.person.documents.upload({ body: { file: text('Invoice.txt') } });

    const viewer = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });

    const me = await viewer.me.get();
    expect(me.user.name).toBe('Vera Lane');
    expect(me.membership.role).toBe('viewer');
    expect((await viewer.documents.get({ path: { id } })).level).toBe('download');
    const refused = await viewer.documents
      .upload({ body: { file: text('Mine.txt') } })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PaperStackError);
    expect(refused).toMatchObject({ status: 403, code: 'not_allowed' });
  });

  it('never adds a second Owner', async () => {
    const { plugin, manifest } = listeningPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });

    await expect(ps.addPerson({ name: 'Other', role: 'owner' as never })).rejects.toThrow(
      'the organization’s one Owner is ps.person',
    );
  });

  it('sends a new version and a restore as version.created, the person adding it the doer', async () => {
    const { plugin, manifest, heard } = listeningPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const member = await ps.addPerson({ name: 'Max Field', role: 'member' });
    const { id } = await member.documents.upload({ body: { file: text('Draft.txt', 'one') } });
    await ps.settle();
    heard.length = 0;

    await member.versions.add({ path: { id }, body: { file: text('Final.txt', 'two') } });
    const restored = await member.versions.restore({ path: { id, number: '1' } });
    await ps.settle();

    const { user } = await member.me.get();
    expect(restored).toMatchObject({ versionNumber: 3, fileName: 'Draft.txt' });
    expect(heard.map((event) => [event.name, event.doer])).toEqual([
      ['version.created', { kind: 'person', userId: user.id, pluginName: null }],
      ['version.created', { kind: 'person', userId: user.id, pluginName: null }],
    ]);
    const versions = (await member.versions.list({ path: { id } })).items;
    expect(versions.map((version) => version.number)).toEqual([3, 2, 1]);
  });

  it('never hands the plugin events about a limited document or anything in a limited folder', async () => {
    const { plugin, manifest, heard } = listeningPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const folder = await ps.person.folders.create({ body: { name: 'HR', parentId: null } });
    await ps.person.access.setFolderLimited({ path: { id: folder.id }, body: { limited: true } });
    const inFolder = await ps.person.documents.upload({
      query: { folder: folder.id },
      body: { file: text('Review.txt') },
    });
    const own = await ps.person.documents.upload({ body: { file: text('Salary.txt') } });
    await ps.settle();
    heard.length = 0;

    await ps.person.access.setDocumentLimited({ path: { id: own.id }, body: { limited: true } });
    await ps.person.versions.add({ path: { id: own.id }, body: { file: text('Salary 2.txt') } });
    await ps.person.versions.add({
      path: { id: inFolder.id },
      body: { file: text('Review 2.txt') },
    });
    await ps.person.documents.moveToTrash({ path: { id: own.id } });
    await ps.person.trash.deleteDocumentForGood({ path: { id: own.id } });
    await ps.settle();

    expect(heard).toEqual([]);
  });

  it('hands the plugin a document’s events again once it follows its folder', async () => {
    const { plugin, manifest, heard } = listeningPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const { id } = await ps.person.documents.upload({ body: { file: text('Plan.txt') } });
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
    await ps.settle();
    heard.length = 0;

    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: false } });
    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.settle();

    expect(heard.map((event) => [event.name, event.data])).toEqual([
      ['document.access_changed', { change: 'followed' }],
      ['document.trashed', {}],
    ]);
  });

  it('sets a document’s text, which the test environment never reads from files', async () => {
    const { plugin, manifest } = listeningPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const { id } = await ps.person.documents.upload({ body: { file: text('Scan.pdf') } });

    const before = await ps.person.documents.getText({ path: { id } });
    ps.setText(id, 'Invoice 42, due in March');

    expect(before).toMatchObject({ state: 'not_read_yet', text: '' });
    expect(await ps.person.documents.getText({ path: { id } })).toEqual({
      versionNumber: 1,
      state: 'read',
      text: 'Invoice 42, due in March',
      cut: false,
      pluginTexts: [],
    });
    expect(() => {
      ps.setText(crypto.randomUUID(), 'Nothing');
    }).toThrow('The test environment has no document');
  });

  it('downloads the uploaded bytes, and previews and thumbnails show one placeholder picture', async () => {
    const { plugin, manifest } = listeningPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const { id, thumbnailUrl } = await ps.person.documents.upload({
      body: { file: text('Notes.txt', 'Call the bank') },
    });

    const download = await ps.person.documents.download({ path: { id } });
    const preview = await ps.person.documents.preview({ path: { id } });
    const thumbnail = await ps.person.versions.getThumbnail({ path: { id, number: '1' } });

    expect(await new Response(download.body).text()).toBe('Call the bank');
    expect(download).toMatchObject({ fileName: 'Notes.txt', contentType: 'text/plain' });
    expect(preview.contentType).toBe('image/webp');
    expect(thumbnail.contentType).toBe('image/webp');
    expect(thumbnailUrl).toBe(`/api/v1/documents/${id}/versions/1/thumbnail`);
  });
});
