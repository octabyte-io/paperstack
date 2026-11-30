import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryTestDatabase } from '../testing/postgres.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

describe('GET /api/v1/search: "Did you mean" guesses', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
    // The harness keeps people: start each test with the owner alone.
    await queryTestDatabase(
      harness.databaseUrl,
      `with gone as (delete from memberships where user_id <> $1 returning user_id)
       delete from users where id <> $1`,
      [harness.owner.userId],
    );
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The problems searching `words` lists, refusing anything but `search_words_not_understood`. */
  async function problemsOf(words: string) {
    const { status, body } = await calls.search(`q=${encodeURIComponent(words)}`);
    expect(status, words).toBe(400);
    expect(body.code, words).toBe('search_words_not_understood');
    return body.problems ?? [];
  }

  /** The guess for the one word `word` searched alone, or `undefined` when there is none. */
  async function guessFor(word: string) {
    const [problem, ...more] = await problemsOf(word);
    expect(more, word).toEqual([]);
    expect(problem, word).toMatchObject({ word, start: 0, end: word.length });
    return problem?.suggestion;
  }

  /** Expects each word searched alone to be guessed as the word beside it (`undefined`: none). */
  async function expectGuesses(guesses: Record<string, string | undefined>) {
    for (const [word, guess] of Object.entries(guesses)) {
      expect(await guessFor(word), word).toBe(guess);
    }
  }

  it("guesses a key at most 2 letters off a built-in key or field's name, none at 3", async () => {
    await calls.field('Customer', 'text');
    await calls.field('Invoice Number', 'text');

    await expectGuesses({
      'custmer:acme': 'customer:acme',
      'CUSTMER:acme': 'customer:acme',
      'custmr:acme': 'customer:acme',
      'cstmr:acme': undefined,
      'tga:paid': 'tag:paid',
      'bfore:2024': 'before:2024',
      'colour:red': undefined,
      '"Invoce Number":INV-1': '"Invoice Number":INV-1',
      '"tga":paid': undefined,
      'has:custmer': 'has:customer',
      'no:tga': 'no:tag',
    });
  });

  it('keeps a leading - and the rest of the word as typed', async () => {
    await calls.field('Customer', 'text');
    const id = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [id]);

    await expectGuesses({
      '-custmer:acme': '-customer:acme',
      'custmer:="Acme, Inc"': 'customer:="Acme, Inc"',
      '-custmer:"a \\" b': '-customer:"a \\" b',
      '-tag:pais': '-tag:paid',
      '-tag:"pais"': '-tag:paid',
    });
  });

  it('guesses a tag, option and file type name, and nothing when none is close', async () => {
    const id = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [id]);
    await calls.tag('Overdue', [id]);
    const region = await calls.field('Region', 'select');
    await calls.option(region, 'Europe');
    await calls.option(region, 'North America');

    await expectGuesses({
      'tag:pais': 'tag:paid',
      'tag:xyz': undefined,
      'region:europ': 'region:europe',
      'region:"north amerika"': 'region:"North America"',
      'region:asia': undefined,
      'type:pfd': 'type:pdf',
      'type:imgae': 'type:image',
      'type:zzz': undefined,
    });
  });

  it("guesses a person's email or whole name, for by: and people fields", async () => {
    await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Sara Khan',
      email: 'Sara@Acme.com',
    });
    await calls.field('Reviewer', 'user');

    await expectGuesses({
      'by:sara@acme.co': 'by:sara@acme.com',
      'by:"Sara Kahn"': 'by:"Sara Khan"',
      'reviewer:"sara kahn"': 'reviewer:"Sara Khan"',
      'by:mr': 'by:me',
      'by:nobody@example.com': undefined,
    });
  });

  it('guesses the one item of a comma list not found, keeping the others as typed', async () => {
    const id = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [id]);
    await calls.tag('Overdue', [id]);
    await calls.tag('Net 30', [id]);

    await expectGuesses({
      'tag:Paid,overdeu': 'tag:Paid,overdue',
      'tag:"Paid",overdeu': 'tag:"Paid",overdue',
      'tag:paid,"Net 3O",overdue': 'tag:paid,"Net 30",overdue',
      'tag:paid,net30': 'tag:paid,"Net 30"',
      'tag:"pais",net30': 'tag:paid,net30',
      '-tag:pais,overdue': '-tag:paid,overdue',
      'type:pdf,wrd': 'type:pdf,word',
    });
  });

  it('lists every problem at once with where each sits and its guess', async () => {
    await calls.field('Customer', 'text');
    const id = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [id]);

    expect(await problemsOf('invoice custmer:acme  -tag:pais type:pfd tag:zzz')).toEqual([
      {
        word: 'custmer:acme',
        start: 8,
        end: 20,
        kind: 'unknown_key',
        suggestion: 'customer:acme',
      },
      {
        word: '-tag:pais',
        start: 22,
        end: 31,
        kind: 'unknown_value',
        key: { kind: 'builtin', name: 'tag' },
        suggestion: '-tag:paid',
      },
      {
        word: 'type:pfd',
        start: 32,
        end: 40,
        kind: 'unknown_value',
        key: { kind: 'builtin', name: 'type' },
        suggestion: 'type:pdf',
      },
      {
        word: 'tag:zzz',
        start: 41,
        end: 48,
        kind: 'unknown_value',
        key: { kind: 'builtin', name: 'tag' },
      },
    ]);
  });
});
