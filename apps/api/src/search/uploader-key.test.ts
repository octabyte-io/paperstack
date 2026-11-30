import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { addOtherOrganization } from '../testing/documents.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, deactivateMembership } from '../testing/users.js';

describe('GET /api/v1/search: by:', () => {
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

  /** The answer's body to searching `words`. */
  const answer = async (words: string) =>
    (await calls.search(`q=${encodeURIComponent(words)}`)).body;

  /** Adds a member of the owner's organization, straight into the database. */
  const addMember = (name: string, email: string) =>
    addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { name, email });

  /** Adds a document uploaded by the user `userId` of the owner's organization. */
  const uploadedBy = (title: string, userId: string) =>
    calls.add({ title }, { organizationId: harness.owner.organizationId, userId });

  /** Ann's (the owner's), Sara's and Mo's uploads, and Sara's and Mo's memberships. */
  async function addUploads() {
    const sara = await addMember('Sara Khan', 'Sara@Acme.com');
    const mo = await addMember('Mo Diaz', 'mo@example.com');
    return {
      sara,
      mo,
      ann: await uploadedBy('Invoice ann', harness.owner.userId),
      saras: await uploadedBy('Invoice sara', sara.userId),
      mos: await uploadedBy('Invoice mo', mo.userId),
    };
  }

  it('finds my own uploads with by:me', async () => {
    const { ann } = await addUploads();

    expect(await found('by:me')).toEqual([ann]);
    expect(await found('BY:Me')).toEqual([ann]);
    expect(await found('by:=me')).toEqual([ann]);
  });

  it('finds nothing with by:me for a plugin, which has no person behind it, not even its installer', async () => {
    await addUploads();
    const token = await addPluginToken(harness, { scopes: ['documents:read'] });
    const response = await fetch(`${harness.url}/api/v1/search?q=${encodeURIComponent('by:me')}`, {
      headers: bearer(token),
    });

    expect(response.status).toBe(200);
    expect(((await response.json()) as { items: unknown[] }).items).toEqual([]);
  });

  it('finds a person by full email or whole name, ignoring case', async () => {
    const { saras } = await addUploads();

    for (const words of [
      'by:sara@acme.com',
      'By:SARA@ACME.COM',
      'by:"Sara Khan"',
      'by:"sara khan"',
    ]) {
      expect(await found(words)).toEqual([saras]);
    }
    expect(await answer('by:sara')).toMatchObject({
      problems: [{ word: 'by:sara', kind: 'unknown_value' }],
    });
  });

  it('finds any of a comma list, and leaves the people out under a leading -', async () => {
    const { ann, saras, mos } = await addUploads();

    expect(await found('by:me,mo@example.com')).toEqual([ann, mos].sort());
    expect(await found('by:me,"Sara Khan"')).toEqual([ann, saras].sort());
    expect(await found('by:"Mo Diaz","Sara Khan"')).toEqual([saras, mos].sort());
    expect(await found('invoice -by:sara@acme.com')).toEqual([ann, mos].sort());
    expect(await found('-by:me')).toEqual([saras, mos].sort());
    expect(await found('by:me by:mo@example.com')).toEqual([]);
  });

  it('still finds the uploads of a deactivated person', async () => {
    const { sara, saras } = await addUploads();
    await deactivateMembership(harness.databaseUrl, sara.membershipId);

    expect(await found('by:sara@acme.com')).toEqual([saras]);
    expect(await found('by:"Sara Khan"')).toEqual([saras]);
  });

  it('echoes the people as id, name and email', async () => {
    const { sara } = await addUploads();

    const { status, body } = await calls.search(`q=${encodeURIComponent('-by:me,SARA@acme.com')}`);

    expect(status).toBe(200);
    expect(body.words).toEqual([
      {
        kind: 'key',
        text: '-by:me,SARA@acme.com',
        start: 0,
        end: 20,
        negated: true,
        key: { kind: 'builtin', name: 'by' },
        value: {
          kind: 'people',
          people: [
            { id: harness.owner.userId, name: 'Ann Lee', email: 'Ann@Example.com' },
            { id: sara.userId, name: 'Sara Khan', email: 'Sara@Acme.com' },
          ],
        },
      },
    ]);
  });

  it('lists a name several people have as several_people, with up to 5 emails as choices', async () => {
    for (const n of [6, 2, 4, 1, 5, 3]) await addMember('Sara', `s${String(n)}@acme.com`);
    await addMember('Mo Diaz', 'mo@example.com');
    const emails = [1, 2, 3, 4, 5].map((n) => `s${String(n)}@acme.com`);

    expect(await answer('invoice -by:mo@example.com,SARA')).toMatchObject({
      code: 'search_words_not_understood',
      problems: [
        {
          word: '-by:mo@example.com,SARA',
          start: 8,
          end: 31,
          kind: 'several_people',
          choices: emails.map((email) => `-by:mo@example.com,${email}`),
        },
      ],
    });
    expect((await answer('by:"Mo Diaz",sara')).problems).toMatchObject([
      { kind: 'several_people', choices: emails.map((email) => `by:"Mo Diaz",${email}`) },
    ]);
    expect((await answer('BY:"sara"')).problems).toEqual([
      {
        word: 'BY:"sara"',
        start: 0,
        end: 9,
        kind: 'several_people',
        key: { kind: 'builtin', name: 'by' },
        choices: emails.map((email) => `BY:${email}`),
      },
    ]);
  });

  it("lists a person who isn't found as unknown_value, never as the list's 404", async () => {
    await addUploads();

    expect(await answer('by:nobody@acme.com by:"No One" by:')).toMatchObject({
      code: 'search_words_not_understood',
      problems: [
        { word: 'by:nobody@acme.com', start: 0, end: 18, kind: 'unknown_value' },
        { word: 'by:"No One"', start: 19, end: 30, kind: 'unknown_value' },
        { word: 'by:', start: 31, end: 34, kind: 'missing_value' },
      ],
    });
  });

  it("never finds another organization's members, nor a user with no membership", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const theirs = await addPerson(harness.databaseUrl, other.organizationId, 'member', {
      name: 'Zed Park',
      email: 'zed@other.com',
    });
    await calls.add(
      { title: 'Invoice' },
      { organizationId: other.organizationId, userId: theirs.userId },
    );
    await queryTestDatabase(
      harness.databaseUrl,
      `insert into users (name, email, password_hash) values ('Lone Wolf', 'lone@acme.com', 'x')`,
    );

    for (const words of ['by:zed@other.com', 'by:"Zed Park"', 'by:lone@acme.com']) {
      expect(await answer(words)).toMatchObject({
        problems: [{ word: words, kind: 'unknown_value' }],
      });
    }
  });
});
