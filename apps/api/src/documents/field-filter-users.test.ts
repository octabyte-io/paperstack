import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization, putInTrash } from '../testing/documents.js';
import { fieldQuery, filterCalls, type FilteredPage, idsOf } from '../testing/field-filter.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, setDeactivated, signIn } from '../testing/users.js';

describe('GET /api/v1/documents?field= on user values', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof filterCalls>;
  /** Mo Diaz and Sara Hill, Members. */
  let mo: { userId: string; membershipId: string; email: string; password: string };
  let sara: typeof mo;
  /** Ann Lee, the owner. */
  let ann: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = filterCalls(harness);
    const { organizationId } = harness.owner;
    ann = harness.owner.userId;
    mo = await addPerson(harness.databaseUrl, organizationId, 'member');
    sara = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Sara Hill',
      email: 'sara@example.com',
    });
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.sql('update memberships set deactivated_at = null where id = $1', [
      sara.membershipId,
    ]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const list = (...conditions: string[]) => calls.list(fieldQuery(...conditions));

  /** A user field holding many users, named Reviewers. */
  const addReviewers = () => calls.addField('Reviewers', 'user', { allowMultiple: true });

  /** The `400` refusing the filter, with this message on `field`. */
  const refusedOnField = (page: FilteredPage, message: string) => {
    expect(page.status).toBe(400);
    expect(page.body.code).toBe('validation_failed');
    expect(page.body.errors).toEqual([{ field: 'field', message }]);
  };

  it('finds a field holding one user by any of the users named', async () => {
    const reviewer = await calls.addField('Reviewer', 'user');
    const byMo = await calls.addValued({ [reviewer]: [mo.userId] }, '2026-10-03T09:00:00Z');
    const bySara = await calls.addValued({ [reviewer]: [sara.userId] }, '2026-10-02T09:00:00Z');
    await calls.addValued({ [reviewer]: [ann] }, '2026-10-01T09:00:00Z');
    await calls.addValued({}, '2026-09-30T09:00:00Z');

    const page = await list(`${reviewer}:any:${mo.userId}`);
    expect(page.status).toBe(200);
    expect(idsOf(page)).toEqual([byMo]);
    expect(idsOf(await list(`${reviewer}:any:${mo.userId}, ${sara.userId.toUpperCase()}`))).toEqual(
      [byMo, bySara],
    );
  });

  it('finds a field holding many users by any of the users named, or all of them', async () => {
    const reviewers = await addReviewers();
    const both = await calls.addValued(
      { [reviewers]: [sara.userId, ann, mo.userId] },
      '2026-10-03T09:00:00Z',
    );
    const moOnly = await calls.addValued({ [reviewers]: [mo.userId] }, '2026-10-02T09:00:00Z');
    const saraOnly = await calls.addValued(
      { [reviewers]: [ann, sara.userId] },
      '2026-10-01T09:00:00Z',
    );
    await calls.addValued({}, '2026-09-30T09:00:00Z');
    const moAndSara = `${mo.userId},${sara.userId}`;

    expect(idsOf(await list(`${reviewers}:any:${moAndSara}`))).toEqual([both, moOnly, saraOnly]);
    expect(idsOf(await list(`${reviewers}:all:${moAndSara}`))).toEqual([both]);
    expect(idsOf(await list(`${reviewers}:all:${sara.userId}`))).toEqual([both, saraOnly]);
  });

  it('reads me as whoever asks, so one link lists each caller their own documents', async () => {
    const reviewer = await calls.addField('Reviewer', 'user');
    const annReviews = await calls.addValued({ [reviewer]: [ann] }, '2026-10-02T09:00:00Z');
    const moReviews = await calls.addValued({ [reviewer]: [mo.userId] }, '2026-10-01T09:00:00Z');
    const link = fieldQuery(`${reviewer}:any:ME`);

    expect(idsOf(await calls.list(link))).toEqual([annReviews]);
    expect(idsOf(await calls.list(link, await signIn(harness.url, mo)))).toEqual([moReviews]);
    expect(idsOf(await list(`${reviewer}:any:me,${sara.userId}`))).toEqual([annReviews]);
  });

  it("finds a deactivated user's documents, and counts a field holding only them as filled", async () => {
    const reviewers = await addReviewers();
    const saraReviews = await calls.addValued(
      { [reviewers]: [sara.userId] },
      '2026-10-02T09:00:00Z',
    );
    const moReviews = await calls.addValued({ [reviewers]: [mo.userId] }, '2026-10-01T09:00:00Z');
    await setDeactivated(harness.url, harness.cookie, sara.membershipId, true);

    expect(idsOf(await list(`${reviewers}:any:${sara.userId}`))).toEqual([saraReviews]);
    expect(idsOf(await list(`${reviewers}:all:${sara.userId}`))).toEqual([saraReviews]);
    expect(idsOf(await list(`${reviewers}:filled`))).toEqual([saraReviews, moReviews]);
    expect(idsOf(await list(`${reviewers}:empty`))).toEqual([]);
  });

  it('finds documents with no users by empty and with some by filled, never from the trash', async () => {
    const reviewers = await addReviewers();
    const reviewed = await calls.addValued({ [reviewers]: [mo.userId] }, '2026-10-03T09:00:00Z');
    const waiting = await calls.addValued({}, '2026-10-02T09:00:00Z');
    const trashed = await calls.addValued({ [reviewers]: [mo.userId] }, '2026-10-01T09:00:00Z');
    const trashedEmpty = await calls.addValued({}, '2026-09-30T09:00:00Z');
    await putInTrash(harness.databaseUrl, [trashed, trashedEmpty], harness.owner, '2026-10-04');

    expect(idsOf(await list(`${reviewers}:filled`))).toEqual([reviewed]);
    expect(idsOf(await list(`${reviewers}:empty`))).toEqual([waiting]);
    expect(idsOf(await list(`${reviewers}:any:${mo.userId}`))).toEqual([reviewed]);
    expect(idsOf(await list(`${reviewers}:all:${mo.userId}`))).toEqual([reviewed]);
  });

  it("answers 404 user_not_found naming every unknown, malformed, only invited or other organization's user", async () => {
    const reviewer = await calls.addField('Reviewer', 'user');
    const reviewers = await addReviewers();
    const other = await addOtherOrganization(harness.databaseUrl);
    // Ivy Ng is a user with a pending invite to this organization, and no membership in it.
    const [invited] = await harness.sql(
      `with ivy as (insert into users (name, email) values ('Ivy Ng', 'ivy@example.com') returning id),
            invite as (insert into invites (organization_id, email, role, invited_by, link_hash,
                                            link_made_by, sent_at, expires_at)
                       values ($1, 'ivy@example.com', 'member', $2, md5('x'), $2, now(),
                               now() + interval '7 days'))
       select id::text from ivy`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    const unknown = crypto.randomUUID();
    await setDeactivated(harness.url, harness.cookie, sara.membershipId, true);

    const page = await list(
      `${reviewer}:any:${mo.userId},not-an-id,${unknown.toUpperCase()}`,
      `${reviewers}:all:${String(invited?.id)},${sara.userId},${other.userId},${unknown}`,
    );
    expect(page.status).toBe(404);
    expect(page.body.code).toBe('user_not_found');
    expect(page.body.userIds).toEqual(['not-an-id', unknown, String(invited?.id), other.userId]);
  });

  it('refuses all on a field holding one user, no user, and the same user twice with 400 on field', async () => {
    const reviewer = await calls.addField('Reviewer', 'user');
    const reviewers = await addReviewers();
    const cases: [string, string][] = [
      [
        `${reviewer}:all:${mo.userId}`,
        `Reviewer: A user field holding one user doesn't offer "all".`,
      ],
      [`${reviewers}:any`, 'Reviewers: Needs a value.'],
      [`${reviewers}:all: , `, 'Reviewers: Needs a value.'],
      [
        `${reviewers}:any:${mo.userId},,${sara.userId}`,
        'Reviewers: Leave no empty place between commas.',
      ],
      [
        `${reviewers}:all:${mo.userId},${mo.userId.toUpperCase()}`,
        'Reviewers: The same user is in the list twice.',
      ],
      [`${reviewer}:any:me,${ann}`, 'Reviewer: The same user is in the list twice.'],
      [`${reviewer}:is:${mo.userId}`, `Reviewer: A user field doesn't offer "is".`],
    ];

    for (const [condition, message] of cases) {
      refusedOnField(await list(condition), message);
    }
  });
});
