import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAuditLog, readEntry } from '../testing/audit.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { copyInviteLink } from '../testing/invites.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

// Sara's script (Sara is the Owner, Ann Lee here) tracks pending invites and the team list from
// events: inviting ali@example.com, resending the invite, copying a new link, cancelling it and Ali
// joining each send one invite or membership event naming only ids and what changed, never the
// email, the link, its token or anyone's name. People events point at the membership.
describe('invites and memberships send events', () => {
  let mailpit: TestMailpit;
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    mailpit = await startTestMailpit();
    // Email set up, so that an invite can be resent.
    harness = await startUploadHarness({
      env: {
        SMTP_HOST: mailpit.smtp.host,
        SMTP_PORT: String(mailpit.smtp.port),
        SMTP_SECURITY: 'none',
        SMTP_FROM_ADDRESS: 'paperstack@example.com',
        PUBLIC_URL: 'https://docs.example.com',
      },
    });
  });

  beforeEach(async () => {
    await harness.reset();
    // Back to Ann alone on the team, with no invites.
    await harness.sql('delete from invites');
    await harness.sql('delete from memberships where user_id <> $1', [harness.owner.userId]);
    await harness.sql('delete from users where id <> $1', [harness.owner.userId]);
  });

  afterAll(async () => {
    await harness.stop();
    await mailpit.stop();
  });

  const call = async (method: string, path: string, body?: unknown, cookie = harness.cookie) => {
    const answer = await callApi(harness.url, cookie, method, path, body);
    expect(answer.status, answer.text).toBeLessThan(300);
    return answer.text ? (JSON.parse(answer.text) as Record<string, unknown>) : {};
  };

  const invite = async (email = 'ali@example.com') =>
    String((await call('POST', '/api/v1/invites', { email })).id);

  /** The newest entry of `activity`, as the single entry answer gives it. */
  async function newest(activity: string) {
    const entries = await readAuditLog(harness.url, harness.cookie, `activity=${activity}`);
    return readEntry(harness.url, harness.cookie, entries[0]?.id ?? '');
  }

  it('inviting ali@example.com sends invite.created about the invite, without the email', async () => {
    const id = await invite();

    const entry = await newest('invite.sent');
    expect(entry.event).toMatchObject({
      name: 'invite.created',
      version: 1,
      happenedAt: entry.happenedAt,
      organizationId: harness.owner.organizationId,
      doer: { kind: 'person', userId: harness.owner.userId },
      subject: { kind: 'invite', id },
      data: {},
    });
  });

  /** The events saved while `act` ran, as their names, subjects and data. */
  async function eventsDuring(act: () => Promise<unknown>) {
    const before = await harness.sql('select id from events');
    await act();
    const seen = new Set(before.map(({ id }) => String(id)));
    return (await harness.sql('select id, name, subject_kind, subject_id, data from events'))
      .filter(({ id }) => !seen.has(String(id)))
      .map(({ name, subject_kind, subject_id, data }) => ({
        name,
        subject: { kind: subject_kind, id: subject_id },
        data,
      }));
  }

  it('resending the invite sends invite.renewed with emailSent true', async () => {
    const id = await invite();

    expect(await eventsDuring(() => call('POST', `/api/v1/invites/${id}/resend`))).toEqual([
      { name: 'invite.renewed', subject: { kind: 'invite', id }, data: { emailSent: true } },
    ]);
  });

  it('making a link to copy sends invite.renewed with emailSent false', async () => {
    const id = await invite();

    expect(await eventsDuring(() => copyInviteLink(harness.url, harness.cookie, id))).toEqual([
      { name: 'invite.renewed', subject: { kind: 'invite', id }, data: { emailSent: false } },
    ]);
  });

  it('cancelling the invite sends invite.cancelled about the invite only', async () => {
    const id = await invite();

    expect(await eventsDuring(() => call('DELETE', `/api/v1/invites/${id}`))).toEqual([
      { name: 'invite.cancelled', subject: { kind: 'invite', id }, data: {} },
    ]);
  });

  it("Ali accepting sends membership.created version 2 about his new membership, with his user id and the invite's id, never his role", async () => {
    const id = await invite();
    const token = await copyInviteLink(harness.url, harness.cookie, id);

    const sent = await eventsDuring(() =>
      call(
        'POST',
        '/api/v1/invites/accept',
        {
          token,
          name: 'Ali Khan',
          password: 'paper boats float well',
        },
        '',
      ),
    );

    const [ali] = await harness.sql(
      `select m.id, m.user_id from memberships m join users u on u.id = m.user_id
       where u.email = 'ali@example.com'`,
    );
    expect(sent).toEqual([
      {
        name: 'membership.created',
        subject: { kind: 'membership', id: ali?.id },
        data: { userId: ali?.user_id, inviteId: id },
      },
    ]);
    const entry = await newest('invite.accepted');
    expect(entry.subject).toMatchObject({ kind: 'invite', id });
    expect(entry.event).toMatchObject({
      name: 'membership.created',
      version: 2,
      doer: { kind: 'person', userId: ali?.user_id },
    });
  });

  describe('Mo Diaz on the team', () => {
    let mo: Awaited<ReturnType<typeof addPerson>>;
    const membership = (change: string, body?: unknown) =>
      call(
        change === 'role' ? 'PATCH' : 'POST',
        `/api/v1/memberships/${mo.membershipId}${change === 'role' ? '' : `/${change}`}`,
        body,
      );

    beforeEach(async () => {
      mo = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    });

    it('changing his role sends membership.updated about his membership', async () => {
      expect(await eventsDuring(() => membership('role', { role: 'admin' }))).toEqual([
        {
          name: 'membership.updated',
          subject: { kind: 'membership', id: mo.membershipId },
          data: { userId: mo.userId, changes: { role: { from: 'member', to: 'admin' } } },
        },
      ]);
    });

    it('deactivating him while he is named on limited folders and documents sends only membership.deactivated', async () => {
      const folder = String(
        (await call('POST', '/api/v1/folders', { name: 'Contracts', parentId: null })).id,
      );
      await limitFolder(harness.url, harness.cookie, folder, [mo.userId], 'view');
      const uploaded = await harness.upload([filePart('Salary agreement.pdf', realPdf(1024))]);
      await limitDocument(harness.url, harness.cookie, String(uploaded.body.id), [
        { userId: mo.userId, level: 'edit' },
      ]);

      expect(await eventsDuring(() => membership('deactivate'))).toEqual([
        {
          name: 'membership.deactivated',
          subject: { kind: 'membership', id: mo.membershipId },
          data: { userId: mo.userId },
        },
      ]);
    });

    it('reactivating him sends membership.reactivated about his membership', async () => {
      await membership('deactivate');

      expect(await eventsDuring(() => membership('reactivate'))).toEqual([
        {
          name: 'membership.reactivated',
          subject: { kind: 'membership', id: mo.membershipId },
          data: { userId: mo.userId },
        },
      ]);
    });
  });

  it('never puts an email, an invite link, its token or a name in an invite or membership event', async () => {
    const id = await invite();
    await call('POST', `/api/v1/invites/${id}/resend`);
    const token = await copyInviteLink(harness.url, harness.cookie, id);
    await call(
      'POST',
      '/api/v1/invites/accept',
      {
        token,
        name: 'Ali Khan',
        password: 'paper boats float well',
      },
      '',
    );
    await call('DELETE', `/api/v1/invites/${await invite('bo@example.com')}`);
    const mo = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    const path = `/api/v1/memberships/${mo.membershipId}`;
    await call('PATCH', path, { role: 'viewer' });
    await call('POST', `${path}/deactivate`);
    await call('POST', `${path}/reactivate`);

    const saved = await harness.sql('select name, data from events');
    expect(saved.map(({ name }) => String(name)).sort()).toEqual([
      'invite.cancelled',
      'invite.created',
      'invite.created',
      'invite.renewed',
      'invite.renewed',
      'membership.created',
      'membership.deactivated',
      'membership.reactivated',
      'membership.updated',
    ]);
    const text = JSON.stringify(saved).toLowerCase();
    for (const secret of [
      'ali@example.com',
      'bo@example.com',
      'mo@example.com',
      'example.com',
      '@',
      'invite#',
      token.toLowerCase(),
      'ali khan',
      'mo diaz',
      'ann lee',
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});
