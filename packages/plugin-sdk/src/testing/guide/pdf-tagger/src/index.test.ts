// The examples of the Developer guide's "Testing your plugin", run as written (the docs'
// code-sample check finds each one here, line for line), on the PDF tagger, the guide's small
// plugin.
import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';
import {
  createTestEnvironment,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import plugin from './index.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
  scopes: string[];
};

// Starting a test environment (its first example is start.test.ts).
it('closes with ps.close()', async () => {
  const ps = await createTestEnvironment({ plugin, manifest });
  await ps.close();
});

// Setting up as a person: the test's own small helpers.
/** Uploads a made-up PDF named `name` as `as` (the Owner by default), and answers its id. */
async function upload(ps: TestEnvironment, name: string, as = ps.person) {
  const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
  const { id } = await as.documents.upload({ body: { file } });
  return id;
}

/** The names of the tags on document `id`. */
async function tagsOn(ps: TestEnvironment, id: string) {
  const document = await ps.person.documents.get({ path: { id } });
  return document.tags.map((tag) => tag.name);
}

// Scopes and settings.
it('sees a scope it lacks refused for real', async () => {
  await using ps = await createTestEnvironment({
    plugin,
    manifest: { ...manifest, scopes: ['documents:write'] },
  });
  await upload(ps, 'Invoice.pdf');
  await ps.settle();
  expect(ps.apiCalls.at(-1)).toMatchObject({ status: 403, code: 'insufficient_scope' });
  expect(ps.failedEvents).toMatchObject([{ tries: 1 }]);
});

it('takes its settings, and a change reaches the next run', async () => {
  await using ps = await createTestEnvironment({
    plugin,
    manifest,
    settings: { tagName: 'Scan' },
  });
  const first = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  await ps.plugin.saveSettings({ tagName: 'Paper' });
  const second = await upload(ps, 'Receipt.pdf');
  await ps.settle();
  expect([await tagsOn(ps, first), await tagsOn(ps, second)]).toEqual([['Scan'], ['Paper']]);
});

it('fails at once on a setting the manifest doesn’t list', async () => {
  await expect(
    createTestEnvironment({ plugin, manifest, settings: { colour: 'red' } }),
  ).rejects.toThrow();
});

it('takes a pick-several setting as a list of its options', async () => {
  const languages = {
    key: 'languages',
    type: 'multi_select',
    label: 'Languages',
    options: [
      { value: 'eng', label: 'English' },
      { value: 'deu', label: 'German' },
    ],
  };
  await using ps = await createTestEnvironment({
    plugin,
    manifest: { ...manifest, settings: [languages] },
    settings: { languages: ['deu', 'eng'] },
  });
  await expect(ps.plugin.saveSettings({ languages: ['pol'] })).rejects.toThrow(
    'Languages can’t hold "pol"',
  );
});

// Setting up as a person.
it('adds a Viewer, refused as the real api refuses them', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const viewer = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });
  await expect(upload(ps, 'Invoice.pdf', viewer)).rejects.toMatchObject({ status: 403 });
});

it('sets a document’s text by hand', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const id = await upload(ps, 'Scan.pdf');
  ps.setText(id, 'Invoice 42, due in March');
  const text = await ps.person.documents.getText({ path: { id } });
  expect(text).toMatchObject({ state: 'read', text: 'Invoice 42, due in March' });
});

it('starts on the words PaperStack read', async () => {
  const reader = definePlugin({
    events: {
      'version.text_read': async (event, ctx) => {
        if (event.data.state !== 'read') return;
        const { text } = await ctx.api.documents.getText({ path: { id: event.subject.id } });
        ctx.log.info(`Read ${String(text.length)} characters of ${event.subject.id}`);
      },
    },
  });
  await using ps = await createTestEnvironment({
    plugin: reader,
    manifest: { ...manifest, events: ['version.text_read'] },
  });
  const id = await upload(ps, 'Scan.pdf');
  ps.setText(id, 'Invoice 42, due in March');
  await ps.settle();
  expect(ps.log.map(({ message }) => message)).toEqual([`Read 24 characters of ${id}`]);
});

// `settle()` and races.
it('makes one PDF tag when two PDFs race to make it', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const first = await upload(ps, 'Invoice.pdf');
  const second = await upload(ps, 'Receipt.pdf');
  await ps.settle();
  expect([await tagsOn(ps, first), await tagsOn(ps, second)]).toEqual([['PDF'], ['PDF']]);
  expect(ps.failedEvents).toEqual([]);
});

it('does nothing before the test settles', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const id = await upload(ps, 'Invoice.pdf');
  expect(await tagsOn(ps, id)).toEqual([]);
});

// Commands and jobs.
it('tags the PDFs already there when an Admin presses the command', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest, enabled: false });
  const id = await upload(ps, 'Invoice.pdf');
  await ps.plugin.enable();
  const admin = await ps.addPerson({ name: 'Ada Admin', role: 'admin' });
  await ps.plugin.pressCommand('tag-existing', { by: admin });
  await ps.settle();
  expect(ps.jobRuns()).toMatchObject([
    { status: 'finished', startedBy: { name: 'Ada Admin' }, failedItems: [] },
  ]);
  expect(await tagsOn(ps, id)).toEqual(['PDF']);
});

it('refuses a Viewer pressing the command', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const viewer = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });
  await expect(ps.plugin.pressCommand('tag-existing', { by: viewer })).rejects.toMatchObject({
    status: 403,
    code: 'not_allowed',
  });
});

it('tags the selected PDFs when a Member picks Tag these', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest, enabled: false });
  const first = await upload(ps, 'First.pdf');
  const second = await upload(ps, 'Second.pdf');
  await ps.plugin.enable();
  const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });
  await ps.plugin.startListAction('tag-these', { documentIds: [first], by: member });
  await ps.settle();
  expect(ps.jobRuns()).toMatchObject([{ startedHow: 'list_action', items: [first] }]);
  expect([await tagsOn(ps, first), await tagsOn(ps, second)]).toEqual([['PDF'], []]);
});

// Plugin calls.
it('answers whether a document has the tag', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const documentId = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  const viewer = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });
  expect(await ps.plugin.call('tagged', { documentId, as: viewer })).toEqual({ tagged: true });
});

it('counts the tagged PDFs for an Admin on the settings page, and refuses a Member', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  await upload(ps, 'Invoice.pdf');
  await ps.settle();
  const admin = await ps.addPerson({ name: 'Ada Admin', role: 'admin' });
  const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });
  expect(await ps.plugin.call('count', { where: 'settings', as: admin })).toEqual({ tagged: 1 });
  await expect(ps.plugin.call('count', { where: 'settings', as: member })).rejects.toMatchObject({
    status: 403,
    code: 'not_allowed',
  });
});

it('shows the tag in its fact line', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const documentId = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  expect(await ps.plugin.facts(documentId, { as: ps.person })).toEqual({ pdf: 'PDF' });
});

// The plain lists.
it('lists what the plugin called and logged', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const id = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  expect(ps.apiCalls.map((call) => `${call.method} ${String(call.status)}`)).toEqual([
    'GET 200',
    'GET 200',
    'POST 201',
    'PUT 200',
  ]);
  expect(ps.log).toEqual([{ level: 'info', message: `Tagged document ${id}` }]);
});
