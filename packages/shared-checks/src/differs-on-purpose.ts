// What the test environment keeps simple on purpose, each marked once with its reason: these run
// only against a real api, and the author docs for the test environment list the same things.
import { expect } from 'vitest';

import type { CheckGroup } from './check.js';
import { pngFile, textOf, upload } from './files.js';
import { addPerson } from './people.js';
import { uniqueWord } from './team-normal-cases.js';
import { expectProblem, refusalOf } from './problems.js';

export const differsOnPurpose: CheckGroup = {
  name: 'kept simple in the test environment',
  checks: [
    {
      name: 'make a preview of an uploaded image',
      differsOnPurpose:
        'the test environment keeps placeholder previews: no document waits for a thumbnail',
      run: async ({ person }) => {
        const file = pngFile('Receipt.png');

        const uploaded = await person.documents.upload({ body: { file } });

        expect(uploaded.thumbnailPending).toBe(true);
      },
    },
    {
      name: 'preview an uploaded text file with its own words',
      differsOnPurpose:
        'the test environment keeps placeholder previews: every preview is one fixed picture',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Notes.txt', 'Call the bank');

        const preview = await person.documents.preview({ path: { id } });

        expect(preview.contentType).toBe('text/plain; charset=utf-8');
        expect(await textOf(preview)).toBe('Call the bank');
      },
    },
    {
      name: 'have no thumbnail of a version until the worker makes one',
      differsOnPurpose:
        'the test environment keeps placeholder thumbnails: every version has one at once',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Notes.txt');

        const refused = await refusalOf(
          person.versions.getThumbnail({ path: { id, number: '1' } }),
        );

        expectProblem(refused, 404, 'thumbnail_not_found');
      },
    },
    {
      name: 'read the text of an uploaded file itself',
      differsOnPurpose:
        'the test environment reads no text from files: a test sets a document’s text with ps.setText',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Notes.txt');

        const text = await person.documents.getText({ path: { id } });

        expect(text).toMatchObject({ versionNumber: 1, state: 'not_read_yet' });
      },
    },
    {
      name: 'rank a title starting with the word searched above one holding it only inside a word',
      differsOnPurpose:
        'the test environment ranks search results more roughly and quotes no snippets of the file text; it finds the same documents',
      run: async ({ person }) => {
        const word = uniqueWord('bericht');
        const starts = await upload(person, `${word}x.txt`);
        const inside = await upload(person, `x${word}.txt`);

        const { items } = await person.search.documents({ query: { q: word } });

        expect(items.map((item) => item.id)).toEqual([starts.id, inside.id]);
      },
    },
    {
      name: 'quote and highlight a plugin’s text in a search result, ranking it as file text',
      pluginScopes: ['documents:write'],
      differsOnPurpose:
        'the test environment ranks documents found by a plugin’s text roughly and quotes no snippets of it; it finds the same documents',
      run: async ({ person, plugin }) => {
        const word = uniqueWord('starbucks');
        const { id } = await upload(person, 'Receipt.txt');
        await plugin.versions.setPluginText({
          path: { id, number: '1' },
          body: { text: `Paid at ${word}` },
        });

        const { items } = await person.search.documents({ query: { q: word } });

        expect(items.map((item) => item.id)).toEqual([id]);
        expect(items[0]?.snippet?.[0]?.parts).toEqual([
          { text: 'Paid at ', match: false },
          { text: word, match: true },
        ]);
      },
    },
    {
      name: 'keep what an edit changed in its audit entry’s details',
      differsOnPurpose:
        'the test environment keeps audit entries simply: one per event, with no details and nothing of the request',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        await person.documents.update({ path: { id }, body: { title: 'March invoice' } });

        const { items } = await person.auditLog.list({
          query: { subject: id, activity: ['document.edited'] },
        });

        expect(items[0]?.details).toMatchObject({
          title: { from: 'Invoice', to: 'March invoice' },
        });
      },
    },
    {
      name: 'keep a record of how each event was delivered, webhooks included',
      differsOnPurpose:
        'the test environment sends no email and no webhooks, and keeps no record of an event’s delivery',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const [entry] = (await person.auditLog.list({ query: { subject: id } })).items;

        const { event } = await person.auditLog.get({ path: { id: entry?.id ?? '' } });

        expect(event).toMatchObject({ name: 'document.created', kept: true });
        expect(event && 'handlers' in event && Array.isArray(event.handlers)).toBe(true);
      },
    },
    {
      name: 'refuse a flood of searches with 429 rate_limited',
      differsOnPurpose:
        'the test environment keeps no rate limits and no brake, so a plugin’s calls are never slowed or refused for coming too fast',
      run: async (organization) => {
        const { ps } = await addPerson(organization, 'viewer');
        let refused: unknown;
        for (let tries = 0; tries < 500 && refused === undefined; tries += 1) {
          refused = await ps.search.documents({ query: { q: 'invoice', limit: 1 } }).then(
            () => undefined,
            (error: unknown) => error,
          );
        }

        expect(refused).toMatchObject({ status: 429, code: 'rate_limited' });
      },
    },
  ],
};
