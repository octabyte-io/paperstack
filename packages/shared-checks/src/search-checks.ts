// Search as the test environment copies it, checked through the real api-client: the same search
// words find the same documents (their order is not compared, as the test environment ranks more
// roughly on purpose), words not understood are refused alike, and limited documents never show
// to a plugin. Each check searches for a word of its own, so other checks' documents never match.
import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { expect } from 'vitest';

import { type CheckGroup, unique } from './check.js';
import { newField } from './field-normal-cases.js';
import { textFile, upload } from './files.js';
import { expectProblem, fieldErrors, refusalOf } from './problems.js';
import { uniqueWord } from './team-normal-cases.js';

/** The ids `q` finds as `ps`, in no particular order. */
async function found(ps: PaperStack, q: string): Promise<string[]> {
  const ids: string[] = [];
  for await (const document of ps.paginate(ps.search.documents, { query: { q, limit: 2 } })) {
    ids.push(document.id);
  }
  return ids.toSorted();
}

const sorted = (...ids: string[]) => ids.toSorted();

const search: CheckGroup = {
  name: 'search',
  checks: [
    {
      name: 'find a word in the title, file name or description, ignoring case and accents, even inside a longer word',
      run: async ({ person }) => {
        const word = uniqueWord('muller');
        const accented = word.replace('muller', 'Müller');
        const titled = await upload(person, `${accented} invoice.txt`);
        const described = await upload(person, 'Letter.txt');
        await person.documents.update({
          path: { id: described.id },
          body: { description: `From X${word}Y, about the bill` },
        });

        expect(await found(person, word.toUpperCase())).toEqual(sorted(titled.id, described.id));
        expect(await found(person, `${word} invoice`)).toEqual([titled.id]);
        expect(await found(person, `${word} -invoice`)).toEqual([described.id]);
        expect(await found(person, `"${word} invoice"`)).toEqual([titled.id]);
        expect(await found(person, `"${word} about"`)).toEqual([]);
      },
    },
    {
      name: 'meet every key word: tags, a field’s value, has: and no:, each turned around by -',
      run: async ({ person }) => {
        const word = uniqueWord('rechnung');
        const tag = await person.tags.create({ body: { name: unique('Paid') } });
        const amount = await newField(person, 'number', 'Amount');
        const big = await upload(person, `${word} big.txt`);
        const small = await upload(person, `${word} small.txt`);
        const none = await upload(person, `${word} none.txt`);
        await person.documents.addTag({ path: { id: big.id, tagId: tag.id } });
        for (const [document, value] of [
          [big, '250'],
          [small, '20'],
        ] as const) {
          await person.documents.setFieldValue({
            path: { id: document.id, fieldId: amount.id },
            body: { value },
          });
        }
        const field = `"${amount.name}"`;

        expect(await found(person, `${word} tag:"${tag.name}"`)).toEqual([big.id]);
        expect(await found(person, `${word} -tag:"${tag.name}"`)).toEqual(
          sorted(small.id, none.id),
        );
        expect(await found(person, `${word} ${field}:>=100`)).toEqual([big.id]);
        expect(await found(person, `${word} ${field}:10..100`)).toEqual([small.id]);
        expect(await found(person, `${word} has:${field}`)).toEqual(sorted(big.id, small.id));
        expect(await found(person, `${word} no:${field}`)).toEqual([none.id]);
        expect(await found(person, `${word} by:me no:tag`)).toEqual(sorted(small.id, none.id));
      },
    },
    {
      name: 'echo every word as understood',
      run: async ({ person }) => {
        const word = uniqueWord('angebot');
        const tag = await person.tags.create({ body: { name: unique('Paid') } });
        const q = `${word} -tag:"${tag.name}"`;

        const page = await person.search.documents({ query: { q } });

        expect(page.words).toEqual([
          { kind: 'free', text: word, start: 0, end: word.length, negated: false, quoted: false },
          {
            kind: 'key',
            text: q.slice(word.length + 1),
            start: word.length + 1,
            end: q.length,
            negated: true,
            key: { kind: 'builtin', name: 'tag' },
            value: { kind: 'tags', tags: [{ id: tag.id, name: tag.name }] },
          },
        ]);
      },
    },
    {
      name: 'refuse words it can’t understand with 400 search_words_not_understood, listing each',
      run: async ({ person }) => {
        const key = uniqueWord('nokey');
        const q = `invoice ${key}:x tag:`;

        const refused = await refusalOf(person.search.documents({ query: { q } }));

        expectProblem(refused, 400, 'search_words_not_understood', {
          problems: [
            { word: `${key}:x`, start: 8, end: 8 + key.length + 2, kind: 'unknown_key' },
            {
              word: 'tag:',
              start: q.length - 4,
              end: q.length,
              kind: 'missing_value',
              key: { kind: 'builtin', name: 'tag' },
            },
          ],
        });
      },
    },
    {
      name: 'refuse no words at all, and a cursor another search gave out, with 400 validation_failed',
      run: async ({ person }) => {
        const word = uniqueWord('vertrag');
        await upload(person, `${word} one.txt`);
        await upload(person, `${word} two.txt`);
        const { nextCursor } = await person.search.documents({ query: { q: word, limit: 1 } });

        const empty = await refusalOf(person.search.documents({ query: { q: ' -- ' } }));
        const other = await refusalOf(
          person.search.documents({ query: { q: `${word} two`, cursor: nextCursor ?? '' } }),
        );

        expectProblem(
          empty,
          400,
          'validation_failed',
          fieldErrors(['q', 'Type something to search for.']),
        );
        expectProblem(
          other,
          400,
          'validation_failed',
          fieldErrors(['cursor', 'Is not a cursor this search gave out.']),
        );
      },
    },
    {
      name: 'never show a plugin a limited document',
      pluginScopes: ['documents:read'],
      run: async ({ person, plugin }) => {
        const word = uniqueWord('gehalt');
        const open = await upload(person, `${word} open.txt`);
        const { id } = await person.documents.upload({ body: { file: textFile(`${word}.txt`) } });
        await person.access.setDocumentLimited({
          path: { id },
          body: { limited: true, people: [] },
        });

        expect(await found(person, word)).toEqual(sorted(open.id, id));
        expect(await found(plugin, word)).toEqual([open.id]);
      },
    },
  ],
};

export const searchChecks: readonly CheckGroup[] = [search];
