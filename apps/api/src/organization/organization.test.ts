import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import type { MembershipRole } from '../database/schema/index.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, signIn } from '../testing/users.js';
import { emptyAuditLogSql, emptyDatabaseSql, recordedEntries } from '../testing/audit.js';

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

const notAllowed = {
  status: 403,
  body: {
    type: 'about:blank',
    title: 'Forbidden',
    status: 403,
    code: 'not_allowed',
    detail: "Your role doesn't allow this.",
  },
};

/** A `400 validation_failed` answer naming `field` (with any message). */
const refusedOn = (field: string) => ({
  status: 400,
  body: { code: 'validation_failed', errors: [{ field, message: expect.any(String) as unknown }] },
});

describe('the organization settings (GET and PATCH /api/v1/organization)', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let ownerCookie: string;
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    // An hour on for each test, so the sign-in brake never counts an earlier test's sign-ins.
    clock.set(new Date(clock.now().getTime() + 60 * 60 * 1000));
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
    ownerCookie = await signIn(url, owner);
    // The owner signing in is no part of what the tests record.
    await sql(emptyAuditLogSql);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function read(cookie = ownerCookie): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/organization`, { headers: { cookie } });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  async function change(body: unknown, cookie = ownerCookie): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/organization`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  const settings = (name: string, slug: string, defaultLevel = 'delete') => ({
    status: 200,
    body: { id: owner.organizationId, name, slug, logoUrl: null, defaultLevel },
  });

  it("answers the organization's id, name, slug, a logoUrl of null and the Default level Delete", async () => {
    expect(await read()).toEqual(settings('Acme Docs', 'acme-docs'));
  });

  it.each(['view', 'download', 'upload', 'edit', 'delete'])(
    'sets the Default level to %s',
    async (defaultLevel) => {
      expect(await change({ defaultLevel })).toEqual(
        settings('Acme Docs', 'acme-docs', defaultLevel),
      );
      expect(await read()).toEqual(settings('Acme Docs', 'acme-docs', defaultLevel));
    },
  );

  it.each([['manage'], ['owner'], [''], [null], [3]])(
    'refuses the Default level %j with validation_failed on defaultLevel',
    async (defaultLevel) => {
      expect(await change({ defaultLevel })).toMatchObject(refusedOn('defaultLevel'));
      expect(await read()).toEqual(settings('Acme Docs', 'acme-docs'));
    },
  );

  it('changes the Default level next to the name, leaving the slug alone', async () => {
    expect(await change({ name: 'Acme Records', defaultLevel: 'view' })).toEqual(
      settings('Acme Records', 'acme-docs', 'view'),
    );
  });

  it('renames the organization, trimmed, leaving the slug alone, and /me shows the new name', async () => {
    const answer = await change({ name: '  Acme Records  ' });

    expect(answer).toEqual(settings('Acme Records', 'acme-docs'));
    expect(await read()).toEqual(settings('Acme Records', 'acme-docs'));
    const me = await fetch(`${url}/api/v1/me`, { headers: { cookie: ownerCookie } });
    expect(await me.json()).toMatchObject({ organization: { name: 'Acme Records' } });
  });

  it.each([
    ['1 character', 'A'],
    ['100 characters', 'n'.repeat(100)],
  ])('accepts a name of %s', async (_, name) => {
    expect(await change({ name })).toEqual(settings(name, 'acme-docs'));
  });

  it.each([
    ['an empty name', ''],
    ['a name of only spaces', '   '],
    ['a name of 101 characters', 'n'.repeat(101)],
  ])('refuses %s with validation_failed on name', async (_, name) => {
    expect(await change({ name })).toMatchObject(refusedOn('name'));
    expect(await read()).toEqual(settings('Acme Docs', 'acme-docs'));
  });

  it.each([
    ['3 characters', 'abc'],
    ['50 characters', 'a'.repeat(50)],
    ['digits and single dashes', 'acme-2-docs'],
  ])('accepts a slug of %s', async (_, slug) => {
    expect(await change({ slug })).toEqual(settings('Acme Docs', slug));
    expect(await read()).toEqual(settings('Acme Docs', slug));
  });

  it('changes the name and slug together', async () => {
    expect(await change({ name: 'Bo & Co', slug: 'bo-and-co' })).toEqual(
      settings('Bo & Co', 'bo-and-co'),
    );
  });

  it.each([
    ['empty', ''],
    ['2 characters', 'ab'],
    ['51 characters', 'a'.repeat(51)],
    ['an uppercase letter', 'Acme-docs'],
    ['a space', 'acme docs'],
    ['an accented letter', 'café'],
    ['an underscore', 'acme_docs'],
    ['a leading dash', '-acme'],
    ['a trailing dash', 'acme-'],
    ['a double dash', 'acme--docs'],
  ])('refuses a slug that is %s with validation_failed on slug', async (_, slug) => {
    expect(await change({ slug })).toMatchObject(refusedOn('slug'));
    expect(await read()).toEqual(settings('Acme Docs', 'acme-docs'));
  });

  it.each([
    ['2 characters', 'ab'],
    ['51 characters', 'a'.repeat(51)],
  ])('says how long a slug may be when it is %s', async (_, slug) => {
    expect(await change({ slug })).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'slug', message: 'Use 3 to 50 characters.' }],
      },
    });
  });

  it.each([
    'admin',
    'api',
    'app',
    'www',
    'settings',
    'login',
    'setup',
    'cloud',
    'help',
    'support',
    'status',
    'mail',
  ])('refuses the reserved word %s with validation_failed on slug', async (slug) => {
    expect(await change({ slug })).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'slug', message: 'This slug is reserved. Choose another.' }],
      },
    });
  });

  it('refuses a slug another organization has with "This slug is already taken."', async () => {
    await sql(`insert into organizations (name, slug) values ('Other Co', 'other-co')`);

    expect(await change({ name: 'Acme Records', slug: 'other-co' })).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'slug', message: 'This slug is already taken.' }],
      },
    });
    expect(await read()).toEqual(settings('Acme Docs', 'acme-docs'));
  });

  it('records organization.edited with the old and new value of what changed, and nothing for a save that changes nothing', async () => {
    await change({ name: 'Bo & Co', slug: 'bo-and-co' });
    await change({ name: 'Bo & Co', slug: 'bo-and-co' });
    await change({});
    await change({ name: ' Bo and Co ', slug: 'bo-and-co' });
    await change({ slug: 'acme' });
    await change({ slug: 'A' });
    // The Default level has its own activity; organization.edited never names it.
    await change({ defaultLevel: 'delete' });

    expect(await recordedEntries(url, ownerCookie)).toEqual([
      {
        activity: 'organization.edited',
        subject: { kind: 'organization', id: owner.organizationId, name: 'Bo and Co' },
        details: { slug: { from: 'bo-and-co', to: 'acme' } },
      },
      {
        activity: 'organization.edited',
        subject: { kind: 'organization', id: owner.organizationId, name: 'Bo and Co' },
        details: { name: { from: 'Bo & Co', to: 'Bo and Co' } },
      },
      {
        activity: 'organization.edited',
        subject: { kind: 'organization', id: owner.organizationId, name: 'Bo & Co' },
        details: {
          name: { from: 'Acme Docs', to: 'Bo & Co' },
          slug: { from: 'acme-docs', to: 'bo-and-co' },
        },
      },
    ]);
  });

  it('records organization.default_level_changed with the old and new level, beside organization.edited, and nothing for the same level again', async () => {
    await change({ defaultLevel: 'view' });
    await change({ defaultLevel: 'view' });
    await change({ name: 'Bo & Co', defaultLevel: 'upload' });

    expect(await recordedEntries(url, ownerCookie)).toEqual([
      {
        activity: 'organization.default_level_changed',
        subject: { kind: 'organization', id: owner.organizationId, name: 'Bo & Co' },
        details: { level: { from: 'view', to: 'upload' } },
      },
      {
        activity: 'organization.edited',
        subject: { kind: 'organization', id: owner.organizationId, name: 'Bo & Co' },
        details: { name: { from: 'Acme Docs', to: 'Bo & Co' } },
      },
      {
        activity: 'organization.default_level_changed',
        subject: { kind: 'organization', id: owner.organizationId, name: 'Acme Docs' },
        details: { level: { from: 'delete', to: 'view' } },
      },
    ]);
  });

  it('records nothing when the slug is taken', async () => {
    await sql(`insert into organizations (name, slug) values ('Other Co', 'other-co')`);

    await change({ name: 'Acme Records', slug: 'other-co' });

    expect(await recordedEntries(url, ownerCookie)).toEqual([]);
  });

  it('accepts the slug the organization already has', async () => {
    expect(await change({ slug: 'acme-docs' })).toEqual(settings('Acme Docs', 'acme-docs'));
  });

  it('refuses an unknown field with validation_failed', async () => {
    expect(await change({ logoUrl: 'https://example.com/logo.png' })).toMatchObject(
      refusedOn('logoUrl'),
    );
  });

  it.each<MembershipRole>(['admin'])('lets an %s read and change the settings', async (role) => {
    const person = await addPerson(database.getConnectionUri(), owner.organizationId, role);
    const cookie = await signIn(url, person);

    expect(await read(cookie)).toEqual(settings('Acme Docs', 'acme-docs'));
    expect(await change({ name: 'Acme Records', defaultLevel: 'upload' }, cookie)).toEqual(
      settings('Acme Records', 'acme-docs', 'upload'),
    );
  });

  it.each<MembershipRole>(['member', 'viewer'])(
    'refuses a %s with 403 not_allowed, changing nothing',
    async (role) => {
      const person = await addPerson(database.getConnectionUri(), owner.organizationId, role);
      const cookie = await signIn(url, person);

      expect(await read(cookie)).toEqual(notAllowed);
      expect(await change({ name: 'Acme Records', slug: 'acme-records' }, cookie)).toEqual(
        notAllowed,
      );
      expect(await change({ defaultLevel: 'view' }, cookie)).toEqual(notAllowed);
      expect(await read()).toEqual(settings('Acme Docs', 'acme-docs'));
    },
  );
});
