import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { capturedLines, type Line } from '../testing/captured-lines.js';
import { addFollower, turnOnFollower } from '../testing/follower-plugin.js';
import { type TestMailpit, startTestMailpit } from '../testing/mailpit.js';
import { askForResetLink, completeReset, mailEnv } from '../testing/password-resets.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { filePart, multipart } from '../testing/upload-harness.js';
import { addPerson, signInAs } from '../testing/users.js';

// Logs name things by id only (ADR 0130): marker values are planted in the main flows (signing in,
// changing a password, a password reset email, an upload whose file text is read, a search, a
// plugin with a secret setting, the error tracker's key, and an export of a folder with its ready email), and no captured line of the api, the worker or the plugin may
// hold any of them. The existing lines that named emails and IP addresses are among those flows. So
// do unexpected failures: a database error naming an email answered as a 500, and a job failing on
// a database error whose query carries the document's text.

const { lines, logger, linesWith } = capturedLines();

/** Every value no line may hold, by what it is; the session cookies and tokens are added as made. */
const markers: Record<string, string> = {
  email: 'Quill.Marker@example.org',
  unknownEmail: 'nobody.marker@example.org',
  ownerEmail: 'Ann@Example.com',
  password: 'violet harbor pw 7731',
  newPassword: 'copper lantern pw 4410',
  resetPassword: 'saffron meadow pw 9052',
  ip: '198.51.100.77',
  fileName: 'Zephyr-ledger-5521',
  folderName: 'Halcyon-folder-3817',
  documentText: 'tangerine-glacier-text',
  searchWord: 'kumquatfjord',
  pluginSecret: 'follower-secret-61b2',
  sentryKey: 'sentry-key-marker-2209',
  inviteEmail: 'Invite.Marker@example.org',
  refusedText: 'persimmon-refused-text',
};

/** The names of the markers some line in `captured` holds, ignoring case (emails are lower-cased). */
const markersIn = (captured: readonly Line[]): string[] => {
  const text = JSON.stringify(captured).toLowerCase();
  return Object.entries(markers)
    .filter(([, value]) => text.includes(value.toLowerCase()))
    .map(([name]) => name);
};

/** The value of a `name=value` cookie, the secret part the browser sends back. */
const cookieValue = (cookie: string) => cookie.slice(cookie.indexOf('=') + 1);

describe('no log line holds a marker', () => {
  const folder = TestPluginsFolder.make();
  let mailpit: TestMailpit;
  let stack: PluginStack;

  /** Calls the api from the marker IP, as `headers` say (a cookie or a token), with `body` as JSON. */
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
    fetch(`${stack.url}${path}`, {
      method,
      headers: { 'x-forwarded-for': markers.ip, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  /** The reset link's token in the newest email to `address`, waiting for it to arrive. */
  const resetToken = (address: string) =>
    vi.waitFor(
      async () => {
        const text = (await mailpit.latestTo(address))?.Text ?? '';
        const token = /\/reset-password#([\w-]+)/.exec(text)?.[1];
        if (token === undefined) throw new Error(`No reset email to ${address} yet`);
        return token;
      },
      { timeout: 10_000, interval: 100 },
    );

  beforeAll(async () => {
    mailpit = await startTestMailpit();
    await addFollower(folder);
    stack = await startPluginStack({
      folder,
      apiLogger: logger,
      workerLogger: logger,
      // Reports on, to an address nothing answers: only the tracker's host may be logged.
      apiEnv: {
        ...mailEnv(mailpit),
        SENTRY_DSN: `http://${markers.sentryKey ?? ''}@127.0.0.1:9/1`,
      },
    });
    markers.ownerCookie = cookieValue(stack.cookie);
  });

  afterAll(async () => {
    await stack.stop();
    await mailpit.stop();
  });

  it('finds a marker planted in a line', () => {
    const planted = capturedLines();
    planted.logger.log(`Reset asked for ${markers.email ?? ''}`, 'Planted');
    expect(markersIn(planted.lines)).toEqual(['email']);
  });

  it('holds none while people sign in, change and reset passwords, upload, search, run a plugin and export', async () => {
    const { email = '', password = '', newPassword = '', resetPassword = '' } = markers;
    const person = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'admin', {
      name: 'Quill Marker',
      email,
      password,
    });
    const first = await signInAs(stack.url, email, password);
    markers.firstCookie = cookieValue(first);
    const changed = await call(
      'PUT',
      '/api/v1/me/password',
      { cookie: first },
      {
        currentPassword: password,
        newPassword,
      },
    );
    expect(changed.status).toBe(204);

    // Five wrong sign-ins pause signing in, which is logged naming the user.
    for (let i = 0; i < 5; i++) {
      await call('POST', '/api/v1/session', {}, { email, password: 'wrong guess here' });
    }
    await linesWith({
      context: 'Brake',
      message: `Sign-in paused for 15 minutes for user ${person.userId} after too many wrong tries`,
    });

    expect((await askForResetLink(stack.url, email, markers.ip)).status).toBe(202);
    expect((await askForResetLink(stack.url, markers.unknownEmail, markers.ip)).status).toBe(202);
    await linesWith({ message: 'Reset asked for an unknown address: no such user' });
    const token = await resetToken(email);
    markers.resetToken = token;
    const reset = await completeReset(
      stack.url,
      { token, password: resetPassword },
      { ip: markers.ip },
    );
    expect(reset.status).toBe(204);
    const cookie = await signInAs(stack.url, email, resetPassword);
    markers.cookie = cookieValue(cookie);

    const accessToken = await addAccessToken(stack.databaseUrl, person.membershipId);
    markers.accessToken = accessToken.token;
    expect((await call('GET', '/api/v1/documents', bearer(accessToken.token))).status).toBe(200);

    await turnOnFollower(stack.url, stack.cookie, markers.pluginSecret ?? '');
    const text = `The hidden phrase is ${markers.documentText ?? ''}, and ${markers.searchWord ?? ''}.`;
    const { body, contentType } = multipart([
      filePart(`${markers.fileName ?? ''}.txt`, text, 'text/plain'),
    ]);
    const uploaded = await fetch(`${stack.url}/api/v1/documents`, {
      method: 'POST',
      headers: { cookie, 'content-type': contentType, 'x-forwarded-for': markers.ip },
      body,
    });
    expect(uploaded.status).toBe(201);
    const { id } = (await uploaded.json()) as { id: string };
    await linesWith({ queue: 'file-texts', message: 'Job done' });
    await linesWith({ plugin: 'follower', message: 'Job item done' });
    await linesWith({ plugin: 'follower', message: 'Saw a new document, holding [secret]' });

    const search = await call('GET', `/api/v1/search?q=${markers.searchWord ?? ''}`, { cookie });
    const found = (await search.json()) as { items?: { id: string }[] };
    expect(found.items?.map((item) => item.id)).toEqual([id]);
    await linesWith({ path: '/api/v1/search', message: 'Request ended' });

    const folder = await call(
      'POST',
      '/api/v1/folders',
      { cookie },
      {
        name: markers.folderName,
        parentId: null,
      },
    );
    const { id: folderId } = (await folder.json()) as { id: string };
    const exported = await call(
      'POST',
      '/api/v1/exports',
      { cookie },
      {
        scope: 'folder',
        folderId,
        versions: 'all',
      },
    );
    expect(exported.status).toBe(202);
    await linesWith({
      context: 'Mail',
      message: `Email export-ready to user ${person.userId}: sent`,
    });
    expect((await mailpit.latestTo(email))?.Subject).toContain(markers.folderName);

    expect(markersIn(lines)).toEqual([]);
  });

  it('holds none when a request and a job fail on a database error', async () => {
    const sql = (statement: string) => queryTestDatabase(stack.databaseUrl, statement);
    const { inviteEmail = '', refusedText = '' } = markers;
    const owner = stack.owner.userId;
    const [other] = await sql(
      `insert into organizations (name, slug) values ('Other Docs', 'other-docs') returning id::text`,
    );
    await sql(
      `insert into invites (organization_id, email, role, invited_by, link_hash, link_made_by, sent_at, expires_at)
       values ('${String(other?.id)}', '${inviteEmail}', 'member', '${owner}', 'marker-hash', '${owner}', now(), now() + interval '7 days')`,
    );
    // An index the api doesn't know of: its unique violation ("Key (lower(email))=(…) already
    // exists", the email in the query's parameters too) is unexpected, so the answer is a 500.
    await sql(`create unique index marker_invites_email_anywhere on invites (lower(email))`);
    const invited = await call(
      'POST',
      '/api/v1/invites',
      { cookie: stack.cookie },
      { email: inviteEmail, role: 'member' },
    );
    expect(invited.status).toBe(500);
    await linesWith({ context: 'Problem', level: 'error' });

    // Saving this document's text fails, and the failed query's parameters hold the text.
    await sql(
      `create function marker_refuse_text() returns trigger language plpgsql as $$
       begin
         if new.body like '%${refusedText}%' then raise exception 'Saving this text is refused'; end if;
         return new;
       end $$`,
    );
    await sql(
      `create trigger marker_refuse_text before insert or update on document_version_texts
       for each row execute function marker_refuse_text()`,
    );
    const { body, contentType } = multipart([
      filePart('refused.txt', `Words to refuse: ${refusedText}.`, 'text/plain'),
    ]);
    const uploaded = await fetch(`${stack.url}/api/v1/documents`, {
      method: 'POST',
      headers: { cookie: stack.cookie, 'content-type': contentType },
      body,
    });
    expect(uploaded.status).toBe(201);
    await linesWith({ queue: 'file-texts', level: 'warn' });

    expect(markersIn(lines)).toEqual([]);
  });
});
