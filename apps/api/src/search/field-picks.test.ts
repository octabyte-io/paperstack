import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryTestDatabase } from '../testing/postgres.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, deactivateMembership } from '../testing/users.js';

describe('GET /api/v1/search: select, multi-select and people fields by name', () => {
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

  /** The ids found by `words`, in any order. */
  const found = async (words: string) => (await calls.find(words)).sort();

  /** The answer to searching `words`. */
  const searching = (words: string) => calls.search(`q=${encodeURIComponent(words)}`);

  /** The `400` listing exactly these problems. */
  const notUnderstood = (...problems: Record<string, unknown>[]) => ({
    status: 400,
    body: { code: 'search_words_not_understood', problems },
  });

  /** The one problem searching `word` (a single word) answers, of `kind`, with `more`. */
  const oneProblem = (word: string, kind: string, more: Record<string, unknown> = {}) =>
    notUnderstood({ word, start: 0, end: word.length, kind, ...more });

  /** A select field "Status" with the options Paid, Open and On Hold, and a document for each and one with none. */
  async function addStatuses() {
    const status = await calls.field('Status', 'select');
    const paid = await calls.option(status, 'Paid');
    const open = await calls.option(status, 'Open');
    const onHold = await calls.option(status, 'On Hold');
    const withStatus = async (title: string, option: string) => {
      const id = await calls.add({ title });
      await calls.setValue(id, status, option);
      return id;
    };
    return {
      status,
      options: { paid, open, onHold },
      paid: await withStatus('A', paid),
      open: await withStatus('B', open),
      onHold: await withStatus('C', onHold),
      none: await calls.add({ title: 'D' }),
    };
  }

  it("finds a select field's option by name, ignoring case, a comma meaning any of", async () => {
    const up = await addStatuses();

    expect(await found('status:paid')).toEqual([up.paid]);
    expect(await found('STATUS:PAID')).toEqual([up.paid]);
    expect(await found('status:"on  hold"')).toEqual([up.onHold]);
    expect(await found('status:paid,open')).toEqual([up.paid, up.open].sort());
    expect(await found('status:=paid,"On hold"')).toEqual([up.paid, up.onHold].sort());
    expect(await found('status:paid status:open')).toEqual([]);
  });

  it('echoes the options as id and name', async () => {
    const up = await addStatuses();
    const { body } = await searching('status:paid,OPEN,paid');

    expect(body.words).toEqual([
      {
        kind: 'key',
        text: 'status:paid,OPEN,paid',
        start: 0,
        end: 21,
        negated: false,
        key: { kind: 'field', id: up.status, name: 'Status', type: 'select' },
        value: {
          kind: 'options',
          options: [
            { id: up.options.paid, name: 'Paid' },
            { id: up.options.open, name: 'Open' },
          ],
        },
      },
    ]);
  });

  it('leaves out what a - option word matches, keeping documents with none; has: and no:', async () => {
    const up = await addStatuses();

    expect(await found('-status:paid')).toEqual([up.open, up.onHold, up.none].sort());
    expect(await found('no:status')).toEqual([up.none]);
    expect(await found('has:status -status:paid,open')).toEqual([up.onHold]);
  });

  it('finds multi-select options, a repeat meaning all of and a comma any of', async () => {
    const regions = await calls.field('Regions', 'multi_select');
    const eu = await calls.option(regions, 'EU');
    const us = await calls.option(regions, 'US');
    const apac = await calls.option(regions, 'APAC');
    const both = await calls.add({ title: 'A' });
    await calls.tick(both, regions, eu, us);
    const euOnly = await calls.add({ title: 'B' });
    await calls.tick(euOnly, regions, eu);
    const asia = await calls.add({ title: 'C' });
    await calls.tick(asia, regions, apac);

    expect(await found('regions:eu')).toEqual([both, euOnly].sort());
    expect(await found('regions:eu regions:US')).toEqual([both]);
    expect(await found('regions:us,apac')).toEqual([both, asia].sort());
    expect(await found('regions:=apac')).toEqual([asia]);
    expect(await found('-regions:eu')).toEqual([asia]);
  });

  it('lists an option the field has not as unknown_value, never the list option_not_found', async () => {
    await addStatuses();
    const other = await calls.field('Priority', 'select');
    await calls.option(other, 'Urgent');

    for (const word of ['status:closed', 'status:paid,closed', '-status:urgent']) {
      expect(await searching(word), word).toMatchObject(oneProblem(word, 'unknown_value'));
    }
    for (const word of ['status:>paid', 'status:<=paid']) {
      expect(await searching(word), word).toMatchObject(oneProblem(word, 'wrong_value'));
    }
    expect(await searching('invoice status: status:,')).toMatchObject(
      notUnderstood(
        { word: 'status:', start: 8, end: 15, kind: 'missing_value' },
        { word: 'status:,', start: 16, end: 24, kind: 'missing_value' },
      ),
    );
  });

  /** A people field "Reviewer" holding many people, and Sara's, Mo's, Ann's (the owner's) and no one's documents. */
  async function addReviews() {
    const { organizationId } = harness.owner;
    const sara = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Sara Khan',
      email: 'Sara@Acme.com',
    });
    const mo = await addPerson(harness.databaseUrl, organizationId, 'member');
    const reviewer = await calls.field('Reviewer', 'user', { allowMultiple: true });
    const reviewedBy = async (title: string, ...userIds: string[]) => {
      const id = await calls.add({ title });
      await calls.setValue(id, reviewer, userIds);
      return id;
    };
    return {
      reviewer,
      sara,
      mo,
      saras: await reviewedBy('A', sara.userId),
      mos: await reviewedBy('B', mo.userId),
      anns: await reviewedBy('C', harness.owner.userId),
      none: await calls.add({ title: 'D' }),
    };
  }

  it('finds a people field by me, a full email or a whole name, a comma meaning any of', async () => {
    const up = await addReviews();

    expect(await found('reviewer:me')).toEqual([up.anns]);
    expect(await found('reviewer:SARA@acme.com')).toEqual([up.saras]);
    expect(await found('reviewer:"sara khan"')).toEqual([up.saras]);
    expect(await found('reviewer:me,mo@example.com')).toEqual([up.anns, up.mos].sort());
    expect(await found('reviewer:=me')).toEqual([up.anns]);
    expect(await found('-reviewer:me')).toEqual([up.saras, up.mos, up.none].sort());
    expect(await found('no:reviewer')).toEqual([up.none]);
  });

  it('still finds a deactivated person, and echoes people as id, name and email', async () => {
    const up = await addReviews();
    await deactivateMembership(harness.databaseUrl, up.sara.membershipId);

    expect(await found('reviewer:sara@acme.com')).toEqual([up.saras]);
    const { body } = await searching('reviewer:"Sara Khan"');
    expect(body.words).toMatchObject([
      {
        key: { kind: 'field', id: up.reviewer, name: 'Reviewer', type: 'user' },
        value: {
          kind: 'people',
          people: [{ id: up.sara.userId, name: 'Sara Khan', email: 'Sara@Acme.com' }],
        },
      },
    ]);
  });

  it('lists a name several people have as several_people with their emails, and nobody as unknown_value', async () => {
    await addReviews();
    await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Sara Khan',
      email: 'sara.khan@example.com',
    });

    expect(await searching('-reviewer:"sara khan"')).toMatchObject(
      oneProblem('-reviewer:"sara khan"', 'several_people', {
        choices: ['-reviewer:sara.khan@example.com', '-reviewer:Sara@Acme.com'],
      }),
    );
    expect(await searching('reviewer:nobody@acme.com')).toMatchObject(
      oneProblem('reviewer:nobody@acme.com', 'unknown_value'),
    );
    expect(await searching('reviewer:>me')).toMatchObject(
      oneProblem('reviewer:>me', 'wrong_value'),
    );
  });
});
