import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, setDeactivated, signIn } from '../testing/users.js';

type Person = Awaited<ReturnType<typeof addPerson>>;

// "HR" is limited to Sara, Tom and Nadia; "HR/Payroll" is limited further to Nadia. Ali, a Member,
// is outside HR. Each layer only narrows.
describe('nested folder access: each limited layer only narrows', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let sara: Person;
  let tom: Person;
  let nadia: Person;
  let ali: Person;
  let cookies: Record<'admin' | 'sara' | 'nadia' | 'ali', string>;
  let hr: string;
  let payroll: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const member = (name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { name, email });
    sara = await member('Sara Khan', 'sara@example.com');
    tom = await member('Tom Berg', 'tom@example.com');
    nadia = await member('Nadia Rahman', 'nadia@example.com');
    ali = await member('Ali Raza', 'ali@example.com');
    const admin = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      name: 'Ada Admin',
      email: 'ada@example.com',
    });
    cookies = {
      admin: await signIn(harness.url, admin),
      sara: await signIn(harness.url, sara),
      nadia: await signIn(harness.url, nadia),
      ali: await signIn(harness.url, ali),
    };
  });

  beforeEach(async () => {
    await harness.reset();
    hr = await make('HR');
    payroll = await make('Payroll', hr);
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId, tom.userId, nadia.userId]);
    await limitFolder(harness.url, harness.cookie, payroll, [nadia.userId]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes a folder as `cookie` (the owner unless given), which must succeed, and answers its id. */
  async function make(name: string, parentId: string | null = null, cookie = harness.cookie) {
    const answer = await callApi(harness.url, cookie, 'POST', '/api/v1/folders', {
      name,
      parentId,
    });
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  const access = (id: string) => `/api/v1/folders/${id}/access`;
  const json = (answer: { status: number; text: string }) => ({
    status: answer.status,
    body: JSON.parse(answer.text) as Record<string, unknown>,
  });
  const read = (id: string, cookie = harness.cookie) =>
    callApi(harness.url, cookie, 'GET', access(id));
  const name = (id: string, userId: string, level = 'delete') =>
    callApi(harness.url, harness.cookie, 'PUT', `${access(id)}/people/${userId}`, { level });
  const unname = (id: string, userId: string) =>
    callApi(harness.url, harness.cookie, 'DELETE', `${access(id)}/people/${userId}`);
  const setLimited = (id: string, limited: boolean) =>
    callApi(harness.url, harness.cookie, 'PUT', `${access(id)}/limited`, { limited });

  /** The names of the people with access to folder `id`, as the Owner reads them, A to Z. */
  async function namesOn(id: string): Promise<string[]> {
    const { people } = JSON.parse((await read(id)).text) as {
      people: { user: { name: string } }[];
    };
    return people.map(({ user }) => user.name);
  }

  /** Whether `cookie` finds folder `id` in the folder list. */
  async function sees(cookie: string, id: string): Promise<boolean> {
    const answer = await callApi(harness.url, cookie, 'GET', '/api/v1/folders');
    const { items } = JSON.parse(answer.text) as { items: { id: string }[] };
    return items.some((folder) => folder.id === id);
  }

  /** What `inner` holds for `folder` limited to Nadia alone. */
  const nadiaOn = (folder: { id: string; name: string }) => ({
    folder,
    people: [
      { user: { id: nadia.userId, name: 'Nadia Rahman', deactivated: false }, level: 'delete' },
    ],
  });

  describe('naming someone', () => {
    it('refuses someone who can’t see the folder it sits in with 409 cannot_see_parent', async () => {
      expect(json(await name(payroll, ali.userId))).toMatchObject({
        status: 409,
        body: { code: 'cannot_see_parent' },
      });
      expect(await namesOn(payroll)).toEqual(['Nadia Rahman']);
    });

    it('names someone who can see the folder it sits in', async () => {
      expect((await name(payroll, sara.userId)).status).toBe(200);

      expect(await namesOn(payroll)).toEqual(['Nadia Rahman', 'Sara Khan']);
    });

    it('refuses a pending invite with 404 user_not_found', async () => {
      const invited = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/invites', {
        email: `zoe-${crypto.randomUUID()}@example.com`,
      });
      expect(invited.status).toBe(201);
      const invite = JSON.parse(invited.text) as { id: string };

      expect(json(await name(hr, invite.id))).toMatchObject({
        status: 404,
        body: { code: 'user_not_found' },
      });
    });
  });

  it('makes a new folder inside HR visible to exactly HR’s people, with no setup', async () => {
    const letters = await make('Letters', hr, cookies.sara);

    expect(json(await read(letters))).toMatchObject({ status: 200, body: { limited: false } });
    expect(await sees(cookies.nadia, letters)).toBe(true);
    expect(await sees(cookies.sara, letters)).toBe(true);
    expect(await sees(cookies.ali, letters)).toBe(false);
  });

  describe('removing someone', () => {
    it('removes them from every limited folder inside, and re-adding them doesn’t bring it back', async () => {
      const year = await make('2024', payroll);
      await limitFolder(harness.url, harness.cookie, year, [nadia.userId]);

      expect(json(await unname(hr, nadia.userId)).body).toMatchObject({
        people: [expect.anything(), expect.anything()],
        inner: [
          { folder: { id: payroll, name: 'Payroll' }, people: [] },
          { folder: { id: year, name: '2024' }, people: [] },
        ],
      });
      expect(await namesOn(payroll)).toEqual([]);
      expect(await namesOn(year)).toEqual([]);

      expect((await name(hr, nadia.userId)).status).toBe(200);
      expect(await namesOn(payroll)).toEqual([]);
      expect(await sees(cookies.nadia, payroll)).toBe(false);
    });

    it('leaves inner lists alone when the person isn’t on them', async () => {
      await unname(hr, tom.userId);

      expect(await namesOn(payroll)).toEqual(['Nadia Rahman']);
    });
  });

  describe('limiting, narrowing and opening a parent', () => {
    it('trims the lists inside a folder when it is limited', async () => {
      const sales = await make('Sales');
      const deals = await make('Deals', sales);
      await limitFolder(harness.url, harness.cookie, deals, [ali.userId, sara.userId]);

      await setLimited(sales, true);
      expect(await namesOn(deals)).toEqual([]);

      await name(sales, ali.userId);
      expect(await namesOn(deals)).toEqual([]);
    });

    it('trims the lists inside again when a reopened folder is limited again', async () => {
      await setLimited(hr, false);
      await name(payroll, ali.userId);
      expect(await namesOn(payroll)).toEqual(['Ali Raza', 'Nadia Rahman']);

      await setLimited(hr, true);

      expect(await namesOn(hr)).toEqual(['Nadia Rahman', 'Sara Khan', 'Tom Berg']);
      expect(await namesOn(payroll)).toEqual(['Nadia Rahman']);
    });

    it('leaves the lists of limited folders inside untouched when a parent is opened', async () => {
      expect(json(await setLimited(hr, false)).body).toMatchObject({
        limited: false,
        inner: [nadiaOn({ id: payroll, name: 'Payroll' })],
      });

      expect(await namesOn(payroll)).toEqual(['Nadia Rahman']);
      expect(await sees(cookies.ali, hr)).toBe(true);
      expect(await sees(cookies.ali, payroll)).toBe(false);
      expect(await sees(cookies.nadia, payroll)).toBe(true);
    });
  });

  it('keeps an emptied inner folder limited, visible only to the Owner and Admins', async () => {
    expect(json(await unname(payroll, nadia.userId)).body).toMatchObject({
      limited: true,
      people: [],
    });

    expect(await sees(harness.cookie, payroll)).toBe(true);
    expect(await sees(cookies.admin, payroll)).toBe(true);
    expect(await sees(cookies.nadia, payroll)).toBe(false);
    expect(await sees(cookies.sara, payroll)).toBe(false);
  });

  describe('leaving the organization', () => {
    it('drops someone removed from the organization off every list', async () => {
      const zoe = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
        name: 'Zoe Park',
        email: `zoe-${crypto.randomUUID()}@example.com`,
      });
      await name(hr, zoe.userId);
      await name(payroll, zoe.userId);

      await harness.sql(`delete from memberships where id = $1`, [zoe.membershipId]);

      expect(await namesOn(hr)).toEqual(['Nadia Rahman', 'Sara Khan', 'Tom Berg']);
      expect(await namesOn(payroll)).toEqual(['Nadia Rahman']);
    });

    it('keeps a deactivated member on every list, marked, so reactivating restores their access', async () => {
      await setDeactivated(harness.url, harness.cookie, nadia.membershipId, true);
      try {
        const deactivated = { id: nadia.userId, name: 'Nadia Rahman', deactivated: true };
        expect(json(await read(hr)).body).toMatchObject({
          people: [{ user: deactivated }, expect.anything(), expect.anything()],
          inner: [{ people: [{ user: deactivated }] }],
        });
      } finally {
        await setDeactivated(harness.url, harness.cookie, nadia.membershipId, false);
      }
      cookies.nadia = await signIn(harness.url, nadia);

      expect(await sees(cookies.nadia, payroll)).toBe(true);
    });
  });

  describe('inner: the limited folders inside, with their people', () => {
    it('lists them at any depth, parents first, side by side A to Z, leaving open ones out', async () => {
      const year = await make('2024', payroll);
      await limitFolder(harness.url, harness.cookie, year, [nadia.userId]);
      const benefits = await make('Benefits', hr);
      await limitFolder(harness.url, harness.cookie, benefits, [nadia.userId]);
      await make('Letters', hr);

      expect(json(await read(hr)).body.inner).toEqual([
        nadiaOn({ id: benefits, name: 'Benefits' }),
        nadiaOn({ id: payroll, name: 'Payroll' }),
        nadiaOn({ id: year, name: '2024' }),
      ]);
      expect(json(await read(payroll)).body.inner).toEqual([nadiaOn({ id: year, name: '2024' })]);
    });

    it('leaves out folders the reader can’t see', async () => {
      await name(hr, sara.userId, 'manage');
      await name(hr, nadia.userId, 'manage');

      expect(json(await read(hr, cookies.sara)).body.inner).toEqual([]);
      expect(json(await read(hr, cookies.nadia)).body.inner).toEqual([
        nadiaOn({ id: payroll, name: 'Payroll' }),
      ]);
      expect(json(await read(hr, cookies.admin)).body.inner).toEqual([
        nadiaOn({ id: payroll, name: 'Payroll' }),
      ]);
    });
  });

  it('never leaves someone on an inner list without the parent when changes race', async () => {
    for (let round = 0; round < 5; round += 1) {
      await name(hr, sara.userId);
      await unname(payroll, sara.userId);

      const [named, removed] = await Promise.all([
        name(payroll, sara.userId),
        unname(hr, sara.userId),
      ]);

      expect(removed.status).toBe(200);
      expect([200, 409]).toContain(named.status);
      expect(await namesOn(hr)).toEqual(['Nadia Rahman', 'Tom Berg']);
      expect(await namesOn(payroll)).toEqual(['Nadia Rahman']);
    }
  });
});
