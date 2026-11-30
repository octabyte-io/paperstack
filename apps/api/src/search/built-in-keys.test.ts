import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: built-in search keys', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The ids found by `words`, in any order. */
  const found = async (words: string) => (await calls.find(words)).sort();

  describe('tag:', () => {
    /** Invoices tagged Paid, Overdue, both and neither, and the tags' ids. */
    async function addTagged() {
      const paid = await calls.add({ title: 'Invoice paid' });
      const overdue = await calls.add({ title: 'Invoice overdue' });
      const both = await calls.add({ title: 'Invoice both' });
      const neither = await calls.add({ title: 'Invoice neither' });
      const report = await calls.add({ title: 'Report paid' });
      const paidTag = await calls.tag('Paid', [paid, both, report]);
      const overdueTag = await calls.tag('Overdue', [overdue, both]);
      return { paid, overdue, both, neither, report, paidTag, overdueTag };
    }

    it('finds the documents with the tag, the key and the name ignoring case', async () => {
      const { paid, both, report } = await addTagged();

      for (const words of ['tag:paid', 'TAG:Paid', 'Tag:PAID', 'tag:=paid']) {
        expect(await found(words)).toEqual([paid, both, report].sort());
      }
    });

    it('needs every tag of a repeated key, and any tag of a comma list', async () => {
      const { paid, overdue, both, report } = await addTagged();

      expect(await found('tag:paid tag:overdue')).toEqual([both]);
      expect(await found('tag:paid,overdue')).toEqual([paid, overdue, both, report].sort());
    });

    it('takes a quoted tag name holding spaces or a comma', async () => {
      const late = await calls.add({ title: 'Invoice late' });
      await calls.tag('Late fee, waived', [late]);

      expect(await found('tag:"late fee, waived"')).toEqual([late]);
    });

    it('leaves out the documents with the tag under a leading -, keeping the untagged', async () => {
      const { overdue, neither } = await addTagged();

      expect(await found('invoice -tag:paid')).toEqual([overdue, neither].sort());
    });

    it('asks for any tag with has:tag and none with no:tag or -has:tag', async () => {
      const { paid, overdue, both, neither, report } = await addTagged();

      expect(await found('has:tag')).toEqual([paid, overdue, both, report].sort());
      expect(await found('HAS:Tag')).toEqual([paid, overdue, both, report].sort());
      expect(await found('no:tag')).toEqual([neither]);
      expect(await found('-has:tag')).toEqual([neither]);
      expect(await found('-no:tag')).toEqual([paid, overdue, both, report].sort());
    });

    it('needs free words and key words to match together', async () => {
      const { paid, both } = await addTagged();

      expect(await found('invoice tag:paid')).toEqual([paid, both].sort());
      expect(await found('tag:paid invoice both')).toEqual([both]);
    });

    it('echoes every word as understood, the tags as id and name', async () => {
      const { paidTag, overdueTag } = await addTagged();

      const { status, body } = await calls.search(
        `q=${encodeURIComponent('invoice -TAG:paid,Overdue has:tag')}`,
      );

      expect(status).toBe(200);
      expect(body.words).toEqual([
        { kind: 'free', text: 'invoice', start: 0, end: 7, negated: false, quoted: false },
        {
          kind: 'key',
          text: '-TAG:paid,Overdue',
          start: 8,
          end: 25,
          negated: true,
          key: { kind: 'builtin', name: 'tag' },
          value: {
            kind: 'tags',
            tags: [
              { id: paidTag, name: 'Paid' },
              { id: overdueTag, name: 'Overdue' },
            ],
          },
        },
        {
          kind: 'key',
          text: 'has:tag',
          start: 26,
          end: 33,
          negated: false,
          key: { kind: 'builtin', name: 'has' },
          value: { kind: 'filled', of: { kind: 'builtin', name: 'tag' } },
        },
      ]);
    });
  });
});
