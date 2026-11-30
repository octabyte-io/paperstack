import type { PaperStackEvent } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin } from '../index.js';
import { createTestEnvironment, type TestEnvironment } from './index.js';

/** A plugin that hears `version.text_read`, `document.created` and `version.created`, and keeps each one. */
function readingPlugin() {
  const heard: PaperStackEvent[] = [];
  const keep = (event: PaperStackEvent) => {
    heard.push(event);
    return Promise.resolve();
  };
  const plugin = definePlugin({
    events: { 'version.text_read': keep, 'document.created': keep, 'version.created': keep },
  });
  const manifest = {
    name: 'words-reader',
    version: '1.0.0',
    displayName: 'Words reader',
    paperstack: '^1.0.0',
    scopes: ['documents:read'],
    events: ['version.text_read', 'document.created', 'version.created'],
  };
  return { plugin, manifest, heard };
}

/** Uploads a file named `name` of type `type` as the Owner, and answers its id. */
async function upload(ps: TestEnvironment, name: string, type = 'application/pdf') {
  const file = new File([`${name} ${crypto.randomUUID()}`], name, { type });
  const { id } = await ps.person.documents.upload({ body: { file } });
  return id;
}

/** Each `version.text_read` heard: its document, data and doer. */
const textReads = (heard: readonly PaperStackEvent[]) =>
  heard
    .filter((event) => event.name === 'version.text_read')
    .map(({ subject, data, doer }) => ({ subject: subject.id, data, doer }));

describe('file text read in the test environment', () => {
  it('sends version.text_read, read, by System, for the current version setText sets', async () => {
    const { plugin, manifest, heard } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Invoice.pdf');
    await ps.settle();
    const [created] = heard.filter((event) => event.name === 'document.created');

    ps.setText(id, 'Invoice 42, due in March');
    await ps.settle();

    expect(textReads(heard)).toEqual([
      {
        subject: id,
        data: { versionId: created?.data.versionId, state: 'read' },
        doer: { kind: 'system', userId: null, pluginName: null },
      },
    ]);
  });

  it('sends version.text_read, failed, for the current version failText marks', async () => {
    const { plugin, manifest, heard } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Broken.pdf');

    ps.failText(id);
    await ps.settle();

    expect(textReads(heard).map(({ data }) => data.state)).toEqual(['failed']);
    expect(await ps.person.documents.getText({ path: { id } })).toEqual({
      versionNumber: 1,
      state: 'failed',
      text: '',
      cut: false,
      pluginTexts: [],
    });
  });

  it('sends it once per version, each new version its own, a later setText only changing the text', async () => {
    const { plugin, manifest, heard } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Invoice.pdf');
    ps.setText(id, 'Invoice 42');
    ps.setText(id, 'Invoice 42, due in March');
    ps.failText(id);
    const file = new File(['%PDF-1.7 second'], 'Invoice.pdf', { type: 'application/pdf' });
    await ps.person.versions.add({ path: { id }, body: { file } });
    ps.setText(id, 'Invoice 42, paid');
    await ps.settle();

    const versions = heard
      .filter((event) => event.name === 'document.created' || event.name === 'version.created')
      .map(({ data }) => data.versionId);
    expect(textReads(heard).map(({ data }) => data)).toEqual([
      { versionId: versions[0], state: 'read' },
      { versionId: versions[1], state: 'read' },
    ]);
    const first = await ps.person.versions.getText({ path: { id, number: '1' } });
    expect(first.state).toBe('failed');
  });

  it('sets or fails the words of the version named, sending version.text_read for that version', async () => {
    const { plugin, manifest, heard } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Invoice.pdf');
    const file = new File(['%PDF-1.7 second'], 'Invoice.pdf', { type: 'application/pdf' });
    await ps.person.versions.add({ path: { id }, body: { file } });

    ps.setText(id, 'Invoice 42', { version: 1 });
    ps.failText(id, { version: 2 });
    await ps.settle();

    const versions = heard
      .filter((event) => event.name === 'document.created' || event.name === 'version.created')
      .map(({ data }) => data.versionId);
    expect(textReads(heard).map(({ data }) => data)).toEqual([
      { versionId: versions[0], state: 'read' },
      { versionId: versions[1], state: 'failed' },
    ]);
    const first = await ps.person.versions.getText({ path: { id, number: '1' } });
    expect(first).toMatchObject({ state: 'read', text: 'Invoice 42' });
  });

  it('starts a restored version not read yet, its own version.text_read sent once setText reads it', async () => {
    const { plugin, manifest, heard } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Invoice.pdf');
    ps.setText(id, 'Invoice 42');
    const file = new File(['%PDF-1.7 second'], 'Invoice.pdf', { type: 'application/pdf' });
    await ps.person.versions.add({ path: { id }, body: { file } });
    await ps.person.versions.restore({ path: { id, number: '1' } });

    expect(await ps.person.documents.getText({ path: { id } })).toMatchObject({
      versionNumber: 3,
      state: 'not_read_yet',
    });
    ps.setText(id, 'Invoice 42');
    await ps.settle();

    const restored = heard
      .filter((event) => event.name === 'version.created')
      .find(({ data }) => data.restoredFromVersionId !== null);
    expect(textReads(heard).map(({ data }) => data)).toHaveLength(2);
    expect(textReads(heard).at(-1)?.data).toEqual({
      versionId: restored?.data.versionId,
      state: 'read',
    });
  });

  it('refuses a version the document doesn’t have, and a picture named as a version', async () => {
    const { plugin, manifest } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Invoice.pdf');
    const photo = new File(['photo'], 'Receipt.jpg', { type: 'image/jpeg' });
    await ps.person.versions.add({ path: { id }, body: { file: photo } });

    expect(() => {
      ps.setText(id, 'Invoice 42', { version: 3 });
    }).toThrow('Invoice.jpg has no version 3: it has versions 1 to 2.');
    expect(() => {
      ps.failText(id, { version: 0 });
    }).toThrow('has no version 0');
    expect(() => {
      ps.setText(id, 'Latte 4.50', { version: 2 });
    }).toThrow('PaperStack never reads the words of a image/jpeg file');
  });

  it('never reads a JPG or PNG, so their text can’t be set and their uploads send nothing', async () => {
    const { plugin, manifest, heard } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const photo = await upload(ps, 'Receipt.jpg', 'image/jpeg');
    const scan = await upload(ps, 'Scan.png', 'image/png');

    expect(() => {
      ps.setText(photo, 'Latte 4.50');
    }).toThrow('PaperStack never reads the words of a image/jpeg file');
    expect(() => {
      ps.failText(scan);
    }).toThrow('PaperStack never reads the words of a image/png file');
    await ps.settle();
    expect(textReads(heard)).toEqual([]);
    expect(await ps.person.documents.getText({ path: { id: scan } })).toMatchObject({
      state: 'not_read_yet',
    });
  });

  it('sends it only to a plugin that may see the document', async () => {
    const { plugin, manifest, heard } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Private.pdf');
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });

    ps.setText(id, 'Private notes');
    await ps.settle();

    expect(textReads(heard)).toEqual([]);
  });

  it('records it in the audit log by System', async () => {
    const { plugin, manifest } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });
    const id = await upload(ps, 'Invoice.pdf');

    ps.setText(id, 'Invoice 42');

    const { items } = await ps.person.auditLog.list({ query: { doer: 'system' } });
    expect(items).toMatchObject([
      { activity: 'version.text_read', doer: { kind: 'system' }, subject: { id } },
    ]);
  });

  it('says plainly when a document is unknown', async () => {
    const { plugin, manifest } = readingPlugin();
    await using ps = await createTestEnvironment({ plugin, manifest });

    expect(() => {
      ps.failText(crypto.randomUUID());
    }).toThrow('The test environment has no document');
  });
});
