import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

type Person = Awaited<ReturnType<typeof addPerson>>;

// "Clients" is open and names Ali "Can view" and Sara "Can edit"; "Clients/Acme" is open and names
// Sara "Can delete"; "Clients/Acme/Secret" is limited to Sara at "Can manage access", and
// "Clients/Acme/Secret/Deep" is open, naming nobody. Tom, a Member named nowhere, gets
// the Default level, so is never listed from above.
describe('the access read says what everyone else gets and where levels come from', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let ali: Person;
  let sara: Person;
  let saraCookie: string;
  let clients: string;
  let acme: string;
  let secret: string;
  let deep: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const member = (name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { name, email });
    ali = await member('Ali Raza', 'ali@example.com');
    sara = await member('Sara Khan', 'sara@example.com');
    await member('Tom Berg', 'tom@example.com');
    saraCookie = await signIn(harness.url, sara);
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.sql(`update organizations set default_level = 'delete'`);
    clients = await make('Clients');
    acme = await make('Acme', clients);
    secret = await make('Secret', acme);
    deep = await make('Deep', secret);
    await name(clients, ali, 'view');
    await name(clients, sara, 'edit');
    await name(acme, sara, 'delete');
    await limitFolder(harness.url, harness.cookie, secret, [sara.userId], 'manage');
  });

  afterAll(async () => {
    await harness.sql(`update organizations set default_level = 'delete'`);
    await harness.stop();
  });

  async function make(folderName: string, parentId: string | null = null) {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: folderName,
      parentId,
    });
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  async function name(folderId: string, person: Person, level: string) {
    const answer = await callApi(
      harness.url,
      harness.cookie,
      'PUT',
      `/api/v1/folders/${folderId}/access/people/${person.userId}`,
      { level },
    );
    expect(answer.status).toBe(200);
  }

  async function read(folderId: string, cookie = harness.cookie) {
    const answer = await callApi(harness.url, cookie, 'GET', `/api/v1/folders/${folderId}/access`);
    expect(answer.status).toBe(200);
    return JSON.parse(answer.text) as Record<string, unknown>;
  }

  const user = (person: Person, personName: string) => ({
    id: person.userId,
    name: personName,
    deactivated: false,
  });

  it('carries the Default level', async () => {
    expect((await read(clients)).defaultLevel).toBe('delete');

    await harness.sql(`update organizations set default_level = 'view'`);

    expect((await read(clients)).defaultLevel).toBe('view');
  });

  it('lists nobody from above on a top folder', async () => {
    expect((await read(clients)).fromAbove).toEqual([]);
  });

  it('lists the closest folder above naming each person, leaving out those named here', async () => {
    const access = await read(acme);

    expect(access.fromAbove).toEqual([
      { user: user(ali, 'Ali Raza'), level: 'view', folder: { id: clients, name: 'Clients' } },
    ]);
    expect(access.people).toEqual([
      {
        user: user(sara, 'Sara Khan'),
        level: 'delete',
        above: { level: 'edit', folder: { id: clients, name: 'Clients' } },
      },
    ]);
  });

  it('lists only the people who can see a folder inside a limited one', async () => {
    const access = await read(deep);

    expect(access.fromAbove).toEqual([
      { user: user(sara, 'Sara Khan'), level: 'manage', folder: { id: secret, name: 'Secret' } },
    ]);
    expect(access.people).toEqual([]);
    expect((await read(secret)).fromAbove).toEqual([]);
  });

  it('answers the same to a Member who manages the folder through a folder above', async () => {
    const access = await read(deep, saraCookie);

    expect(access).toMatchObject({ defaultLevel: 'delete', fromAbove: [{ level: 'manage' }] });
  });

  it('stops listing someone from above once they are named here', async () => {
    await name(acme, ali, 'upload');

    const access = await read(acme);

    expect(access.fromAbove).toEqual([]);
    expect(access.people).toContainEqual({
      user: user(ali, 'Ali Raza'),
      level: 'upload',
      above: { level: 'view', folder: { id: clients, name: 'Clients' } },
    });
  });
});
