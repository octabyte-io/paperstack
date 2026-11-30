import type { PaperStackEvent } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin } from '../index.js';
import { createTestEnvironment } from './index.js';

/** A plugin that hands in the words it "reads" in each new image, as an OCR plugin would. */
const reader = {
  plugin: definePlugin({
    events: {
      'document.created': async (event, ctx) => {
        const { id } = event.subject;
        const document = await ctx.api.documents.get({ path: { id } });
        if (document.mimeType !== 'image/png') return;
        const saved = await ctx.api.versions.setPluginText({
          path: { id, number: String(document.versionNumber) },
          body: { text: 'STARBUCKS Store 1234\nLatte 4.50' },
        });
        ctx.log.info(`Handed in, cut: ${String(saved.cut)}`);
      },
    },
  }),
  manifest: {
    name: 'reader',
    version: '1.0.0',
    displayName: 'Reader',
    paperstack: '^1.0.0',
    scopes: ['documents:write'],
    events: ['document.created'],
  },
};

/** A 1×1 PNG image. */
const png = new File(
  [
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
      'base64',
    ),
  ],
  'receipt.png',
  { type: 'image/png' },
);

describe('plugin text in the test environment', () => {
  it('finds a document by the words a plugin handed in, and lists them in its text', async () => {
    await using ps = await createTestEnvironment(reader);
    const { id } = await ps.person.documents.upload({ body: { file: png } });

    await ps.settle();

    const { items } = await ps.person.search.documents({ query: { q: 'starbucks latte' } });
    expect(items.map((item) => item.id)).toEqual([id]);
    const { pluginTexts } = await ps.person.documents.getText({ path: { id } });
    expect(pluginTexts).toEqual([
      {
        plugin: 'reader',
        text: 'STARBUCKS Store 1234\nLatte 4.50',
        cut: false,
        savedAt: expect.any(String) as string,
      },
    ]);
    expect(ps.log.map(({ message }) => message)).toEqual(['Handed in, cut: false']);
  });

  it('saves plugin text as another plugin hands it in, sending version.text_saved by that plugin', async () => {
    const heard: PaperStackEvent[] = [];
    const keep = (event: PaperStackEvent) => {
      heard.push(event);
      return Promise.resolve();
    };
    const listener = definePlugin({
      events: { 'document.created': keep, 'version.text_saved': keep },
    });
    await using ps = await createTestEnvironment({
      plugin: listener,
      manifest: {
        ...reader.manifest,
        name: 'listener',
        events: ['document.created', 'version.text_saved'],
      },
    });
    const { id } = await ps.person.documents.upload({ body: { file: png } });

    ps.setPluginText(id, 'ocr', ' STARBUCKS  Store 1234\r\nLatte\t4.50 ');
    ps.setPluginText(id, 'ocr', 'STARBUCKS Store 1234\nLatte 4.50');
    await ps.settle();

    const { pluginTexts } = await ps.person.documents.getText({ path: { id } });
    expect(pluginTexts).toEqual([
      {
        plugin: 'ocr',
        text: 'STARBUCKS Store 1234\nLatte 4.50',
        cut: false,
        savedAt: expect.any(String) as string,
      },
    ]);
    const [created] = heard.filter((event) => event.name === 'document.created');
    const saved = heard.filter((event) => event.name === 'version.text_saved');
    expect(saved.map(({ subject, data, doer }) => ({ subject: subject.id, data, doer }))).toEqual([
      {
        subject: id,
        data: { versionId: created?.data.versionId, plugin: 'ocr' },
        doer: { kind: 'plugin', userId: null, pluginName: 'ocr' },
      },
    ]);
  });

  it('hands in plugin text for the version named, one no longer current, its version.text_saved naming it', async () => {
    const heard: PaperStackEvent[] = [];
    const keep = (event: PaperStackEvent) => {
      heard.push(event);
      return Promise.resolve();
    };
    const listener = definePlugin({
      events: { 'document.created': keep, 'version.text_saved': keep },
    });
    await using ps = await createTestEnvironment({
      plugin: listener,
      manifest: {
        ...reader.manifest,
        name: 'listener',
        events: ['document.created', 'version.text_saved'],
      },
    });
    const { id } = await ps.person.documents.upload({ body: { file: png } });
    await ps.person.versions.add({ path: { id }, body: { file: png } });

    ps.setPluginText(id, 'ocr', 'Latte 4.50', { version: 1 });
    await ps.settle();

    const [created] = heard.filter((event) => event.name === 'document.created');
    const saved = heard.filter((event) => event.name === 'version.text_saved');
    expect(saved.map(({ data }) => data)).toEqual([
      { versionId: created?.data.versionId, plugin: 'ocr' },
    ]);
    const first = await ps.person.versions.getText({ path: { id, number: '1' } });
    expect(first.pluginTexts.map(({ text }) => text)).toEqual(['Latte 4.50']);
    const current = await ps.person.documents.getText({ path: { id } });
    expect(current.pluginTexts).toEqual([]);
    expect(() => {
      ps.setPluginText(id, 'ocr', 'Latte 4.50', { version: 3 });
    }).toThrow('receipt.png has no version 3: it has versions 1 to 2.');
  });

  it('never hands the plugin under test the text it is said to have handed in itself', async () => {
    const heard: string[] = [];
    const listener = definePlugin({
      events: {
        'version.text_saved': (event) => {
          heard.push(event.subject.id);
          return Promise.resolve();
        },
      },
    });
    await using ps = await createTestEnvironment({
      plugin: listener,
      manifest: { ...reader.manifest, events: ['version.text_saved'] },
    });
    const { id } = await ps.person.documents.upload({ body: { file: png } });

    ps.setPluginText(id, 'reader', 'Latte 4.50');
    await ps.settle();

    expect(heard).toEqual([]);
    expect(() => {
      ps.setPluginText(crypto.randomUUID(), 'ocr', 'Nothing');
    }).toThrow('The test environment has no document');
  });
});
