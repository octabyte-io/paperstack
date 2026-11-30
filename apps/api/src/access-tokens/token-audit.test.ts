import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditEntry } from '../audit/audit-entries.schemas.js';
import { linkHash } from '../database/link-token.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { emptyAuditLog, readAuditLog } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { multipart, filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { makeToken } from './token-format.js';

describe('audit entries made through an access token', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();
  /** Mo Diaz, a Member, signed in on a browser too. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
    member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Mo Diaz',
      email: 'mo@example.com',
    });
    memberCookie = await signIn(harness.url, member);
  });

  beforeEach(async () => {
    await harness.sql('truncate access_tokens');
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const memberToken = (options: Parameters<typeof addAccessToken>[2] = {}) =>
    addAccessToken(harness.databaseUrl, member.membershipId, options);

  /** Uploads a small note as whoever `headers` say (Mo's browser unless a token is sent). */
  async function upload(headers: Record<string, string>, name = 'note.txt') {
    const { body, contentType } = multipart([filePart(name, 'hello', 'text/plain')]);
    const response = await fetch(`${harness.url}/api/v1/documents`, {
      method: 'POST',
      headers: { cookie: memberCookie, 'content-type': contentType, ...headers },
      body,
    });
    return response.status;
  }

  /** Renames document `id` as whoever `headers` say. */
  async function rename(id: string, title: string, headers: Record<string, string>) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ title }),
    });
    return response.status;
  }

  const log = (query = '') => readAuditLog(harness.url, harness.cookie, query);

  /** What an entry says about who did it and through what. */
  const by = ({ activity, doer, accessToken, fromCommandLine }: AuditEntry) => ({
    activity,
    doer: doer.name,
    accessToken,
    fromCommandLine,
  });

  it("keeps the token's user as doer and names the token, for an upload and an edit", async () => {
    const backup = await memberToken({ name: 'Backup script' });
    const [documentId] = await addDocuments(
      harness.databaseUrl,
      { organizationId: harness.owner.organizationId, userId: member.userId },
      1,
    );

    expect(await upload(bearer(backup.token))).toBe(201);
    expect(await rename(String(documentId), 'Renamed by script', bearer(backup.token))).toBe(200);

    const token = { id: backup.id, name: 'Backup script', hint: backup.hint };
    expect((await log()).map(by)).toEqual([
      { activity: 'document.edited', doer: 'Mo Diaz', accessToken: token, fromCommandLine: false },
      {
        activity: 'document.uploaded',
        doer: 'Mo Diaz',
        accessToken: token,
        fromCommandLine: false,
      },
    ]);
  });

  it('leaves the token empty for the same change from a browser', async () => {
    await memberToken();
    const [documentId] = await addDocuments(
      harness.databaseUrl,
      { organizationId: harness.owner.organizationId, userId: member.userId },
      1,
    );

    expect(await upload({})).toBe(201);
    expect(await rename(String(documentId), 'Renamed in a browser', { cookie: memberCookie })).toBe(
      200,
    );

    expect((await log()).map(by)).toEqual([
      { activity: 'document.edited', doer: 'Mo Diaz', accessToken: null, fromCommandLine: false },
      { activity: 'document.uploaded', doer: 'Mo Diaz', accessToken: null, fromCommandLine: false },
    ]);
  });

  it('keeps the name the token had then, after it is renamed', async () => {
    const backup = await memberToken({ name: 'Backup script' });
    expect(await upload(bearer(backup.token))).toBe(201);
    await harness.sql(`update access_tokens set name = 'Nightly backup' where id = '${backup.id}'`);

    expect((await log()).map((entry) => entry.accessToken?.name)).toEqual(['Backup script']);
  });

  describe('?accessToken=', () => {
    it("lists only that token's work, newest first, a page at a time", async () => {
      const backup = await memberToken({ name: 'Backup script' });
      const scanner = await memberToken({ name: 'Scanner inbox' });
      for (const name of ['one.txt', 'two.txt', 'three.txt']) {
        expect(await upload(bearer(backup.token), name)).toBe(201);
      }
      expect(await upload(bearer(scanner.token), 'scanned.txt')).toBe(201);
      expect(await upload({}, 'browser.txt')).toBe(201);

      const names: string[] = [];
      let cursor: string | null = null;
      do {
        const response = await fetch(
          `${harness.url}/api/v1/audit-entries?accessToken=${backup.id.toUpperCase()}&limit=2${
            cursor === null ? '' : `&cursor=${cursor}`
          }`,
          { headers: { cookie: harness.cookie } },
        );
        expect(response.status).toBe(200);
        const page = (await response.json()) as { items: AuditEntry[]; nextCursor: string | null };
        names.push(...page.items.map((item) => item.subject.name));
        cursor = page.nextCursor;
      } while (cursor !== null);

      expect(names).toEqual(['three', 'two', 'one']);
    });

    it('still finds the work of a token that has been deleted', async () => {
      const backup = await memberToken();
      expect(await upload(bearer(backup.token))).toBe(201);
      await harness.sql('truncate access_tokens');

      expect((await log(`accessToken=${backup.id}`)).map((entry) => entry.activity)).toEqual([
        'document.uploaded',
      ]);
    });

    it('refuses something that is not an id', async () => {
      const response = await fetch(`${harness.url}/api/v1/audit-entries?accessToken=backup`, {
        headers: { cookie: harness.cookie },
      });

      expect(response.status).toBe(400);
    });
  });

  it('writes no entry for a refused token call', async () => {
    const reader = await memberToken({ scopes: ['documents:read'] });
    const [documentId] = await addDocuments(
      harness.databaseUrl,
      { organizationId: harness.owner.organizationId, userId: member.userId },
      1,
    );

    // A wrong token, a token without the scope, and a token on an internal endpoint.
    expect(await upload(bearer(makeToken()))).toBe(401);
    expect(await rename(String(documentId), 'Nope', bearer(reader.token))).toBe(403);
    const signOut = await fetch(`${harness.url}/api/v1/sessions`, {
      method: 'DELETE',
      headers: bearer(reader.token),
    });
    expect(signOut.status).toBe(403);

    expect(await log()).toEqual([]);
  });

  it('never keeps the token or its hash in an entry or a log line', async () => {
    const backup = await memberToken();
    expect(await upload(bearer(backup.token))).toBe(201);
    expect(
      await upload(bearer(`${backup.token.slice(0, -1)}${backup.token.endsWith('x') ? 'y' : 'x'}`)),
    ).toBe(401);

    const rows = JSON.stringify(await harness.sql('select * from audit_entries'));
    const logged = logger.entries.map((entry) => entry.message).join('\n');
    for (const secret of [backup.token, linkHash(backup.token)]) {
      expect(rows).not.toContain(secret);
      expect(logged).not.toContain(secret);
    }
    expect(rows).toContain(backup.hint);
  });
});
