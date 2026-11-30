// The rules the test environment copies exactly, checked through the real api-client as a person:
// not found and name taken, the most tags a document carries, input checks, and page sizes and
// cursors, with every number from the shared limits.
import { documentTagsMax, pageSize, tagNameMaxLength } from '@paperstack/limits';
import { expect } from 'vitest';

import { type CheckGroup, unique } from './check.js';
import { allOf, textFile, upload } from './files.js';
import { expectProblem, fieldErrors, refusalOf } from './problems.js';

const tags: CheckGroup = {
  name: 'tags',
  checks: [
    {
      name: 'refuse a name another tag has, ignoring case, with 409 tag_name_taken carrying it',
      run: async ({ person }) => {
        const name = unique('Paid');
        const paid = await person.tags.create({ body: { name } });

        const refused = await refusalOf(
          person.tags.create({ body: { name: ` ${name.toUpperCase()} ` } }),
        );

        expectProblem(refused, 409, 'tag_name_taken', { tag: paid });
      },
    },
    {
      name: 'answer an unknown or malformed tag id with 404 tag_not_found',
      run: async ({ person }) => {
        for (const id of [crypto.randomUUID(), 'not-an-id']) {
          expectProblem(
            await refusalOf(person.tags.delete({ path: { id } })),
            404,
            'tag_not_found',
          );
        }
      },
    },
    {
      name: 'refuse a name longer than the shared limit with 400 validation_failed',
      run: async ({ person }) => {
        const refused = await refusalOf(
          person.tags.create({ body: { name: 'x'.repeat(tagNameMaxLength + 1) } }),
        );

        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(['name', `Must be at most ${String(tagNameMaxLength)} characters.`]),
        );
      },
    },
    {
      name: 'rename and delete, and then the documents no longer carry them',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const tag = await person.tags.create({ body: { name: unique('Paid') } });
        await person.documents.addTag({ path: { id, tagId: tag.id } });
        const name = unique('Settled');

        const renamed = await person.tags.update({ path: { id: tag.id }, body: { name } });
        expect(renamed).toMatchObject({ name, documentCount: 1 });
        await person.tags.delete({ path: { id: tag.id } });

        expect((await person.documents.get({ path: { id } })).tags).toEqual([]);
      },
    },
  ],
};

const documents: CheckGroup = {
  name: 'documents',
  checks: [
    {
      name: 'name a re-upload of the same bytes as a duplicate',
      run: async ({ person }) => {
        const text = crypto.randomUUID();
        const first = await upload(person, 'Invoice.txt', text);
        const again = await upload(person, 'Copy.txt', text);

        expect(first.duplicateOf).toEqual([]);
        expect(again.duplicateOf).toEqual([
          {
            documentId: first.id,
            title: 'Invoice',
            versionNumber: 1,
            isCurrentVersion: true,
            inTrash: false,
          },
        ]);
      },
    },
    {
      name: 'answer an unknown or malformed document id with 404 document_not_found',
      run: async ({ person }) => {
        for (const id of [crypto.randomUUID(), 'not-an-id']) {
          expectProblem(
            await refusalOf(person.documents.get({ path: { id } })),
            404,
            'document_not_found',
          );
        }
      },
    },
  ],
};

const documentTags: CheckGroup = {
  name: 'a document’s tags',
  checks: [
    {
      name: 'stop at the shared limit with 409 too_many_tags',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        for (let index = 0; index < documentTagsMax; index += 1) {
          const tag = await person.tags.create({ body: { name: unique('Tag') } });
          await person.documents.addTag({ path: { id, tagId: tag.id } });
        }
        const oneMore = await person.tags.create({ body: { name: unique('One more') } });

        const one = await refusalOf(person.documents.addTag({ path: { id, tagId: oneMore.id } }));
        const many = await refusalOf(
          person.documents.changeTags({ body: { documentIds: [id], add: [oneMore.id] } }),
        );

        expectProblem(one, 409, 'too_many_tags');
        expectProblem(many, 409, 'too_many_tags', { documentIds: [id] });
      },
    },
    {
      name: 'answer an unknown document with 404 document_not_found, listing them in a bulk change',
      run: async ({ person }) => {
        const tag = await person.tags.create({ body: { name: unique('Paid') } });
        const missing = crypto.randomUUID();

        const one = await refusalOf(
          person.documents.addTag({ path: { id: missing, tagId: tag.id } }),
        );
        const many = await refusalOf(
          person.documents.changeTags({ body: { documentIds: [missing], add: [tag.id] } }),
        );

        expectProblem(one, 404, 'document_not_found');
        expectProblem(many, 404, 'document_not_found', { documentIds: [missing] });
      },
    },
    {
      name: 'answer an unknown tag in a bulk change with 404 tag_not_found, listing them',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const missing = crypto.randomUUID();

        const refused = await refusalOf(
          person.documents.changeTags({ body: { documentIds: [id], add: [missing] } }),
        );

        expectProblem(refused, 404, 'tag_not_found', { tagIds: [missing] });
      },
    },
  ],
};

const inputChecks: CheckGroup = {
  name: 'input checks',
  checks: [
    {
      name: 'refuse input the public file refuses with 400 validation_failed, listing each field',
      run: async ({ person }) => {
        const refused = await refusalOf(
          person.tags.create({ body: { name: unique('Paid'), colour: 'red' } as never }),
        );

        expectProblem(refused, 400, 'validation_failed', fieldErrors(['colour', 'Unknown field.']));
      },
    },
    {
      name: 'refuse a page larger than the largest page size',
      run: async ({ person }) => {
        const refused = await refusalOf(
          person.documents.list({ query: { limit: pageSize.largest + 1 } }),
        );

        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(['limit', `Must be at most ${String(pageSize.largest)}.`]),
        );
      },
    },
    {
      name: 'refuse a cursor the list never gave out',
      run: async ({ person }) => {
        const refused = await refusalOf(person.tags.list({ query: { cursor: 'made-up' } }));

        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(['cursor', 'Is not a cursor this list gave out.']),
        );
      },
    },
    {
      name: 'refuse an upload that sends no form with 400 validation_failed',
      run: async ({ person }) => {
        const refused = await refusalOf(
          person.documents.upload({ body: { file: undefined as unknown as File } }),
        );

        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(['file', 'Must be sent as multipart/form-data.']),
        );
      },
    },
  ],
};

const pages: CheckGroup = {
  name: 'pages',
  checks: [
    {
      name: 'hold the default page size, then go on with the real cursor',
      run: async ({ person }) => {
        const tag = await person.tags.create({ body: { name: unique('Scans') } });
        const ids: string[] = [];
        for (let index = 0; index <= pageSize.default; index += 1) {
          const file = textFile(`Scan ${String(index)}.txt`);
          ids.push((await person.documents.upload({ body: { file } })).id);
        }
        await person.documents.changeTags({ body: { documentIds: ids, add: [tag.id] } });

        const first = await person.documents.list({ query: { tag: [tag.id] } });
        const next = await person.documents.list({
          query: { tag: [tag.id], cursor: first.nextCursor ?? '' },
        });

        expect(first.items).toHaveLength(pageSize.default);
        expect(first.items[0]?.fileName).toBe(`Scan ${String(pageSize.default)}.txt`);
        expect(next.items.map((document) => document.fileName)).toEqual(['Scan 0.txt']);
        expect(next.nextCursor).toBeNull();
      },
    },
    {
      name: 'read a whole list through the api-client’s own paging',
      run: async ({ person }) => {
        const words = unique('words');
        for (const name of ['delta', 'Alpha', 'charlie', 'Bravo']) {
          await person.tags.create({ body: { name: `${words} ${name}` } });
        }

        const read = await allOf(
          person.paginate(person.tags.list, { query: { q: words, limit: 1 } }),
        );

        expect(read.map((tag) => tag.name.slice(words.length + 1))).toEqual([
          'Alpha',
          'Bravo',
          'charlie',
          'delta',
        ]);
      },
    },
    {
      name: 'keep each tag order, newest first and most used first',
      run: async ({ person }) => {
        const words = unique('order');
        const { id } = await upload(person, 'Invoice.txt');
        const made = [];
        for (const name of ['Old', 'Used', 'New']) {
          made.push(await person.tags.create({ body: { name: `${words} ${name}` } }));
        }
        await person.documents.addTag({ path: { id, tagId: made[1]?.id ?? '' } });

        const newest = await allOf(
          person.paginate(person.tags.list, { query: { q: words, sort: 'newest', limit: 2 } }),
        );
        const mostUsed = await person.tags.list({
          query: { q: words, sort: 'most_used', limit: 1 },
        });

        expect(newest.map((tag) => tag.id)).toEqual(made.map((tag) => tag.id).toReversed());
        expect(mostUsed.items.map((tag) => tag.id)).toEqual([made[1]?.id]);
      },
    },
  ],
};

export const ruleChecks: readonly CheckGroup[] = [
  tags,
  documents,
  documentTags,
  inputChecks,
  pages,
];
