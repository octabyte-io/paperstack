// Plugin text as the test environment copies it, checked through the real api-client: a plugin
// hands in words for a version of a document it sees, one text per version for each plugin,
// replaced by its next hand-in; search finds the document by them and its text reads list them.
// Only a plugin token with `documents:write` may hand text in, and a document it can't see, one in
// the trash or a version the document never had is refused, changing nothing.
import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { expect } from 'vitest';

import type { CheckGroup } from './check.js';
import { textFile, upload } from './files.js';
import { expectProblem, refusalOf } from './problems.js';
import { uniqueWord } from './team-normal-cases.js';

/** Hands in `text` as `plugin`'s text for version `number` (`1` unless given) of document `id`. */
const handIn = (plugin: PaperStack, id: string, text: string, number = '1') =>
  plugin.versions.setPluginText({ path: { id, number }, body: { text } });

/** The ids `q` finds as `ps`, in no particular order. */
async function found(ps: PaperStack, q: string): Promise<string[]> {
  const { items } = await ps.search.documents({ query: { q, limit: 100 } });
  return items.map((item) => item.id).toSorted();
}

/** The plugin texts of document `id`'s current version, as `ps` reads them. */
const pluginTextsOf = async (ps: PaperStack, id: string) =>
  (await ps.documents.getText({ path: { id } })).pluginTexts;

const pluginText: CheckGroup = {
  name: 'plugin text',
  checks: [
    {
      name: 'keep a plugin’s text for a version, found by search and listed in the text reads',
      pluginScopes: ['documents:write'],
      run: async ({ person, plugin }) => {
        const word = uniqueWord('starbucks');
        const { id } = await upload(person, 'Receipt.txt');

        const saved = await handIn(plugin, id, `Paid at ${word}, latte 4.50`);

        expect(saved).toEqual({ plugin: saved.plugin, cut: false, savedAt: saved.savedAt });
        expect(await found(person, word)).toEqual([id]);
        expect(await found(plugin, `"paid at ${word}"`)).toEqual([id]);
        expect(await pluginTextsOf(person, id)).toEqual([
          {
            plugin: saved.plugin,
            text: `Paid at ${word}, latte 4.50`,
            cut: false,
            savedAt: saved.savedAt,
          },
        ]);
        expect(await person.versions.getText({ path: { id, number: '1' } })).toMatchObject({
          pluginTexts: [{ plugin: saved.plugin, text: `Paid at ${word}, latte 4.50` }],
        });
      },
    },
    {
      name: 'replace a plugin’s own earlier text, and keep the same text again as it was',
      pluginScopes: ['documents:write'],
      run: async ({ person, plugin }) => {
        const before = uniqueWord('harbour');
        const after = uniqueWord('platform');
        const { id } = await upload(person, 'Ticket.txt');
        await handIn(plugin, id, before);

        const replaced = await handIn(plugin, id, after);
        const again = await handIn(plugin, id, after);

        expect(again).toEqual(replaced);
        expect(await found(person, before)).toEqual([]);
        expect(await found(person, after)).toEqual([id]);
        expect(await pluginTextsOf(person, id)).toEqual([
          { plugin: replaced.plugin, text: after, cut: false, savedAt: replaced.savedAt },
        ]);
      },
    },
    {
      name: 'keep text for an older version by its number, searched only once it is current',
      pluginScopes: ['documents:write'],
      run: async ({ person, plugin }) => {
        const word = uniqueWord('quittung');
        const { id } = await upload(person, 'Receipt.txt');
        await person.versions.add({
          path: { id },
          body: { file: new File([crypto.randomUUID()], 'Receipt.txt', { type: 'text/plain' }) },
        });

        await handIn(plugin, id, word, '1');

        expect(await found(person, word)).toEqual([]);
        expect(await pluginTextsOf(person, id)).toEqual([]);
        expect(
          (await person.versions.getText({ path: { id, number: '1' } })).pluginTexts,
        ).toMatchObject([{ text: word }]);
        await person.versions.restore({ path: { id, number: '1' } });
        expect(await found(person, word)).toEqual([]);
      },
    },
    {
      name: 'search only the current version’s plugin text once a newer version is added, keeping the older text',
      pluginScopes: ['documents:write'],
      run: async ({ person, plugin }) => {
        const older = uniqueWord('rechnung');
        const newer = uniqueWord('invoice');
        const withText = await upload(person, 'Invoice.txt');
        const withoutText = await upload(person, 'Letter.txt');
        await handIn(plugin, withText.id, older);
        await handIn(plugin, withoutText.id, older);

        for (const { id } of [withText, withoutText]) {
          await person.versions.add({ path: { id }, body: { file: textFile('Scan.txt') } });
        }
        await handIn(plugin, withText.id, newer, '2');

        expect(await found(person, older)).toEqual([]);
        expect(await found(person, newer)).toEqual([withText.id]);
        expect(await pluginTextsOf(person, withoutText.id)).toEqual([]);
        for (const { id } of [withText, withoutText]) {
          expect(
            (await person.versions.getText({ path: { id, number: '1' } })).pluginTexts,
          ).toMatchObject([{ text: older }]);
        }
      },
    },
    {
      name: 'tidy a text as plain text and keep its first 1,000,000 characters, saying it was cut',
      pluginScopes: ['documents:write'],
      run: async ({ person, plugin }) => {
        const { id } = await upload(person, 'Long.txt');
        const tidied = await upload(person, 'Tidy.txt');

        const saved = await handIn(plugin, id, 'a '.repeat(600_000));
        await handIn(plugin, tidied.id, '  Total:\t4.50\r\n\r\nThank\u0000 you  ');

        expect(saved.cut).toBe(true);
        const [kept] = await pluginTextsOf(person, id);
        expect(kept?.text.length).toBe(1_000_000);
        expect(kept?.cut).toBe(true);
        expect((await pluginTextsOf(person, tidied.id))[0]?.text).toBe('Total: 4.50\n\nThank you');
      },
    },
    {
      name: 'refuse a person handing in text with 403 plugin_only',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Receipt.txt');

        expectProblem(await refusalOf(handIn(person, id, 'Starbucks')), 403, 'plugin_only');
        expect(await pluginTextsOf(person, id)).toEqual([]);
      },
    },
    {
      name: 'refuse a plugin without documents:write with 403 insufficient_scope, naming the scope',
      pluginScopes: ['documents:read'],
      run: async ({ person, plugin }) => {
        const { id } = await upload(person, 'Receipt.txt');

        const refused = await refusalOf(handIn(plugin, id, 'Starbucks'));

        expectProblem(refused, 403, 'insufficient_scope');
        expect(refused.headers.get('www-authenticate')).toBe(
          'Bearer realm="paperstack", error="insufficient_scope", scope="documents:write"',
        );
      },
    },
    {
      name: 'refuse a hidden, trashed or unknown document and an unknown version with the same 404, changing nothing',
      pluginScopes: ['documents:write'],
      run: async ({ person, plugin }) => {
        const limited = await upload(person, 'Limited.txt');
        await person.access.setDocumentLimited({
          path: { id: limited.id },
          body: { limited: true },
        });
        const trashed = await upload(person, 'Trashed.txt');
        await person.documents.moveToTrash({ path: { id: trashed.id } });
        const kept = await upload(person, 'Kept.txt');

        for (const id of [limited.id, trashed.id, crypto.randomUUID(), 'not-an-id']) {
          expectProblem(
            await refusalOf(handIn(plugin, id, 'Starbucks')),
            404,
            'document_not_found',
          );
        }
        for (const number of ['2', '0', 'one']) {
          expectProblem(
            await refusalOf(handIn(plugin, kept.id, 'Starbucks', number)),
            404,
            'version_not_found',
          );
        }
        await person.trash.restoreDocument({ path: { id: trashed.id } });
        for (const id of [limited.id, trashed.id, kept.id]) {
          expect(await pluginTextsOf(person, id)).toEqual([]);
        }
      },
    },
  ],
};

export const pluginTextChecks: readonly CheckGroup[] = [pluginText];
