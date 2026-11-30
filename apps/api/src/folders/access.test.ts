import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, deactivateMembership, signIn } from '../testing/users.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

describe('a folder’s access: /api/v1/folders/:id/access', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let sara: Awaited<ReturnType<typeof addPerson>>;
  let ali: Awaited<ReturnType<typeof addPerson>>;
  let vic: Awaited<ReturnType<typeof addPerson>>;
  let admin: Awaited<ReturnType<typeof addPerson>>;
  let cookies: Record<'admin' | 'sara' | 'ali' | 'viewer', string>;
  let hr: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const people = async (role: 'admin' | 'member' | 'viewer', name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, role, { name, email });
    admin = await people('admin', 'Ada Admin', 'ada@example.com');
    sara = await people('member', 'Sara Khan', 'sara@example.com');
    ali = await people('member', 'Ali Raza', 'ali@example.com');
    vic = await people('viewer', 'Vic Viewer', 'vic@example.com');
    cookies = {
      admin: await signIn(harness.url, admin),
      sara: await signIn(harness.url, sara),
      ali: await signIn(harness.url, ali),
      viewer: await signIn(harness.url, vic),
    };
  });

  beforeEach(async () => {
    await harness.reset();
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'HR',
      parentId: null,
    });
    hr = (JSON.parse(made.text) as { id: string }).id;
  });

  afterAll(async () => {
    await harness.stop();
  });

  const access = (id = hr) => `/api/v1/folders/${id}/access`;
  const read = (cookie = harness.cookie, id = hr) =>
    callApi(harness.url, cookie, 'GET', access(id));
  const setLimited = (limited: unknown, cookie = harness.cookie, id = hr) =>
    callApi(harness.url, cookie, 'PUT', `${access(id)}/limited`, { limited });
  const name = (userId: string, cookie = harness.cookie, body: unknown = { level: 'delete' }) =>
    callApi(harness.url, cookie, 'PUT', `${access()}/people/${userId}`, body);
  const unname = (userId: string, cookie = harness.cookie) =>
    callApi(harness.url, cookie, 'DELETE', `${access()}/people/${userId}`);
  const json = (answer: { status: number; text: string }) => ({
    status: answer.status,
    body: JSON.parse(answer.text) as Record<string, unknown>,
  });
  /** The Members and Viewers of the organization (never the Owner and Admins), A to Z, with their roles. */
  const everyoneBut = () => [
    { user: { id: ali.userId, name: 'Ali Raza', deactivated: false }, maxLevel: 'manage' },
    { user: { id: sara.userId, name: 'Sara Khan', deactivated: false }, maxLevel: 'manage' },
    { user: { id: vic.userId, name: 'Vic Viewer', deactivated: false }, maxLevel: 'download' },
  ];
  /** What a top folder's access adds when nothing above names anyone: the Default level, Can delete. */
  const noneAbove = { defaultLevel: 'delete', fromAbove: [] };
  const levelTooLow = {
    status: 403,
    body: {
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      code: 'level_too_low',
      detail: "Your level in this folder doesn't allow this.",
    },
  };
  /** The level in folder `id` (HR) of whoever is signed in with `cookie`, as their folder list says it. */
  const levelOf = async (cookie: string, id = hr) => {
    const answer = await callApi(harness.url, cookie, 'GET', '/api/v1/folders');
    const { items } = JSON.parse(answer.text) as { items: { id: string; level: string }[] };
    return items.find((folder) => folder.id === id)?.level;
  };

  it('starts a folder open to everyone, naming nobody', async () => {
    expect(json(await read())).toEqual({
      status: 200,
      body: { limited: false, people: [], inner: [], canBeNamed: everyoneBut(), ...noneAbove },
    });
  });

  it('lets the Owner limit a folder, name people A to Z, take one off and open it again', async () => {
    expect(json(await setLimited(true))).toEqual({
      status: 200,
      body: { limited: true, people: [], inner: [], canBeNamed: everyoneBut(), ...noneAbove },
    });
    await name(sara.userId);
    const named = json(await name(ali.userId));
    expect(named).toEqual({
      status: 200,
      body: {
        limited: true,
        people: [
          { user: { id: ali.userId, name: 'Ali Raza', deactivated: false }, level: 'delete' },
          { user: { id: sara.userId, name: 'Sara Khan', deactivated: false }, level: 'delete' },
        ],
        inner: [],
        canBeNamed: everyoneBut(),
        ...noneAbove,
      },
    });

    expect(json(await unname(ali.userId)).body).toEqual({
      limited: true,
      people: [{ user: expect.objectContaining({ id: sara.userId }) as unknown, level: 'delete' }],
      inner: [],
      canBeNamed: everyoneBut(),
      ...noneAbove,
    });
    expect(json(await setLimited(false)).body).toMatchObject({ limited: false });
  });

  it('lets an Admin change access the same way', async () => {
    expect((await setLimited(true, cookies.admin)).status).toBe(200);
    expect((await name(sara.userId, cookies.admin)).status).toBe(200);
    expect((await unname(sara.userId, cookies.admin)).status).toBe(200);
  });

  it('keeps a folder limited, to the Owner and Admins only, when its list is emptied', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);

    await unname(sara.userId);

    expect(json(await read())).toEqual({
      status: 200,
      body: { limited: true, people: [], inner: [], canBeNamed: everyoneBut(), ...noneAbove },
    });
    expect((await read(cookies.sara)).status).toBe(404);
  });

  it('naming someone twice keeps one entry', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId, sara.userId]);

    expect(json(await read()).body.people).toHaveLength(1);
  });

  it('shows a deactivated person on the list as deactivated', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);
    await deactivateMembership(harness.databaseUrl, sara.membershipId);
    try {
      expect(json(await read()).body.people).toEqual([
        { user: { id: sara.userId, name: 'Sara Khan', deactivated: true }, level: 'delete' },
      ]);
    } finally {
      await harness.sql(`update memberships set deactivated_at = null where id = $1`, [
        sara.membershipId,
      ]);
    }
  });

  it('refuses naming a deactivated person with 409 user_deactivated, keeping one already named', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);
    await deactivateMembership(harness.databaseUrl, sara.membershipId);
    await deactivateMembership(harness.databaseUrl, ali.membershipId);
    try {
      expect(json(await name(ali.userId))).toMatchObject({
        status: 409,
        body: {
          code: 'user_deactivated',
          detail: "Ali Raza is deactivated and can't be added.",
          user: { id: ali.userId, name: 'Ali Raza', deactivated: true },
        },
      });
      expect((await name(sara.userId)).status).toBe(200);
      expect(json(await read()).body.people).toEqual([
        { user: { id: sara.userId, name: 'Sara Khan', deactivated: true }, level: 'delete' },
      ]);
    } finally {
      await harness.sql(`update memberships set deactivated_at = null where id = any($1)`, [
        [sara.membershipId, ali.membershipId],
      ]);
    }
  });

  it('names someone on a folder that stays open, at their own level there', async () => {
    expect(json(await name(sara.userId, harness.cookie, { level: 'view' }))).toMatchObject({
      status: 200,
      body: {
        limited: false,
        people: [{ user: { id: sara.userId }, level: 'view' }],
      },
    });
    expect(await levelOf(cookies.sara)).toBe('view');
    expect(await levelOf(cookies.ali)).toBe('delete');
  });

  it.each(['view', 'download', 'upload', 'edit', 'delete', 'manage'])(
    'saves %s as sent and changes it again',
    async (level) => {
      await name(sara.userId, harness.cookie, { level: 'edit' });

      expect(json(await name(sara.userId, harness.cookie, { level })).body.people).toEqual([
        { user: { id: sara.userId, name: 'Sara Khan', deactivated: false }, level },
      ]);
      expect(await levelOf(cookies.sara)).toBe(level);
    },
  );

  it('saves a level above the role as sent, and caps it on every request', async () => {
    expect(json(await name(vic.userId, harness.cookie, { level: 'edit' })).body.people).toEqual([
      { user: { id: vic.userId, name: 'Vic Viewer', deactivated: false }, level: 'edit' },
    ]);
    expect(await levelOf(cookies.viewer)).toBe('download');
  });

  it('refuses naming or removing the Owner or an Admin with 409 always_every_level', async () => {
    for (const userId of [harness.owner.userId, admin.userId]) {
      for (const answer of [await name(userId), await unname(userId)]) {
        expect(json(answer)).toEqual({
          status: 409,
          body: {
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            code: 'always_every_level',
            detail: 'The Owner and Admins always have every level.',
          },
        });
      }
    }
  });

  it('never lists the Owner or an Admin one by one, even when named before they were', async () => {
    await harness.sql(
      `insert into folder_people (folder_id, membership_id, level) values ($1, $2, 'view')`,
      [hr, admin.membershipId],
    );

    expect(json(await read()).body.people).toEqual([]);
    expect(await levelOf(cookies.admin)).toBe('manage');
  });

  it.each([
    ['an unknown level', { level: 'owner' }],
    ['no level', {}],
    ['an unknown field', { level: 'delete', note: 'x' }],
  ])('refuses %s with 400 validation_failed', async (_, body) => {
    expect(json(await name(sara.userId, harness.cookie, body))).toMatchObject({
      status: 400,
      body: { code: 'validation_failed' },
    });
  });

  it('refuses a limited value that is not true or false with 400 validation_failed', async () => {
    expect(json(await setLimited('yes'))).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'limited' }] },
    });
  });

  it.each([
    ['an unknown', () => Promise.resolve(unknownId)],
    ['a malformed', () => Promise.resolve('not-a-user')],
    [
      "another organization's",
      async () => (await addOtherOrganization(harness.databaseUrl)).userId,
    ],
  ])('refuses naming or removing %s user with 404 user_not_found', async (_, userOf) => {
    await setLimited(true);
    const userId = await userOf();

    expect(json(await name(userId))).toMatchObject({
      status: 404,
      body: { code: 'user_not_found' },
    });
    expect(json(await unname(userId))).toMatchObject({
      status: 404,
      body: { code: 'user_not_found' },
    });
  });

  it('refuses a Viewer reading or changing access with 403 not_allowed, even named Manage access', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);
    await name(vic.userId, harness.cookie, { level: 'manage' });

    for (const answer of [
      await read(cookies.viewer),
      await read(cookies.viewer, unknownId),
      await setLimited(false, cookies.viewer),
      await name(ali.userId, cookies.viewer),
      await unname(sara.userId, cookies.viewer),
    ]) {
      expect(json(answer)).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    }
    expect(json(await read()).body).toMatchObject({ limited: true });
  });

  it('refuses a Member below Manage access reading or changing access with 403 level_too_low', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);
    const before = await read();

    for (const answer of [
      await read(cookies.sara),
      await setLimited(false, cookies.sara),
      await name(ali.userId, cookies.sara),
      await unname(sara.userId, cookies.sara),
    ]) {
      expect(json(answer)).toEqual(levelTooLow);
    }
    expect(await read()).toEqual(before);
  });

  it('lets a Member with Manage access read and change access, other managers and themselves included', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [ali.userId]);
    await name(sara.userId, harness.cookie, { level: 'manage' });
    await name(ali.userId, harness.cookie, { level: 'manage' });

    expect(json(await read(cookies.sara)).body).toMatchObject({ limited: true });
    expect(json(await name(vic.userId, cookies.sara, { level: 'view' })).status).toBe(200);
    expect(json(await name(ali.userId, cookies.sara, { level: 'edit' })).status).toBe(200);
    expect(json(await setLimited(false, cookies.sara)).status).toBe(200);
    expect(json(await unname(sara.userId, cookies.sara)).body.people).toEqual([
      { user: { id: ali.userId, name: 'Ali Raza', deactivated: false }, level: 'edit' },
      { user: { id: vic.userId, name: 'Vic Viewer', deactivated: false }, level: 'view' },
    ]);
  });

  it('follows Manage access from a folder above', async () => {
    await name(sara.userId, harness.cookie, { level: 'manage' });
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Payroll',
      parentId: hr,
    });
    const payroll = (JSON.parse(made.text) as { id: string }).id;

    expect((await read(cookies.sara, payroll)).status).toBe(200);
    expect(json(await read(cookies.ali, payroll))).toEqual(levelTooLow);
  });

  it('takes Manage access away on the next request when a manager lowers themselves', async () => {
    await name(sara.userId, harness.cookie, { level: 'manage' });

    expect((await name(sara.userId, cookies.sara, { level: 'edit' })).status).toBe(200);

    expect(json(await read(cookies.sara))).toEqual(levelTooLow);
    expect(json(await name(sara.userId, cookies.sara, { level: 'manage' }))).toEqual(levelTooLow);
    expect(await levelOf(cookies.sara)).toBe('edit');
  });

  it('lists who can see the folder it sits in, deactivated marked, for naming them', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId, vic.userId]);
    await deactivateMembership(harness.databaseUrl, vic.membershipId);
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Payroll',
      parentId: hr,
    });
    const payroll = (JSON.parse(made.text) as { id: string }).id;
    try {
      expect(json(await read(harness.cookie, payroll)).body.canBeNamed).toEqual([
        { user: { id: sara.userId, name: 'Sara Khan', deactivated: false }, maxLevel: 'manage' },
        { user: { id: vic.userId, name: 'Vic Viewer', deactivated: true }, maxLevel: 'download' },
      ]);
    } finally {
      await harness.sql(`update memberships set deactivated_at = null where id = $1`, [
        vic.membershipId,
      ]);
    }
  });

  it('answers someone who can’t see the folder exactly as for a folder that never existed', async () => {
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);

    const missing = await read(cookies.ali, unknownId);
    expect(missing.status).toBe(404);
    expect(await read(cookies.ali)).toEqual(missing);
    expect(await read(cookies.ali, 'not-a-folder')).toEqual(missing);
  });

  it.each([
    ['reading', () => read(harness.cookie, unknownId)],
    ['limiting', () => setLimited(true, harness.cookie, unknownId)],
    [
      'naming someone',
      () =>
        callApi(harness.url, harness.cookie, 'PUT', `${access(unknownId)}/people/${sara.userId}`, {
          level: 'delete',
        }),
    ],
    [
      'removing someone',
      () =>
        callApi(
          harness.url,
          harness.cookie,
          'DELETE',
          `${access(unknownId)}/people/${sara.userId}`,
        ),
    ],
  ])('answers %s on a folder that never existed with 404 folder_not_found', async (_, call) => {
    expect(json(await call())).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
  });

  it("refuses another organization's folder with 404 folder_not_found", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, 'Theirs', $2) returning id::text`,
      [other.organizationId, other.userId],
    );

    expect(json(await setLimited(true, harness.cookie, String(theirs?.id)))).toMatchObject({
      status: 404,
      body: { code: 'folder_not_found' },
    });
  });
});
