import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../database/migrate.js';
import { SetupCode } from '../setup/setup-code.js';
import { startApi } from '../start-api.js';
import { emptyDatabaseSql, readAuditLog } from '../testing/audit.js';
import { ctrlC, runCommand } from '../testing/fake-terminal.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv, testDoorSocket } from '../testing/test-api-env.js';
import { signInAs } from '../testing/users.js';

// `paperstack setup` against a real api on a fresh database, through its local-only door: the
// script form `paperstack dev` uses, the questions at a terminal, and every refusal.

const password = 'correct horse battery staple';
const script = [
  'setup',
  '--organization',
  'Acme Docs',
  '--name',
  'Ann Lee',
  '--email',
  'ann@example.com',
  '--password-stdin',
];
const setUp =
  'PaperStack is set up: Acme Docs (acme-docs), owner Ann Lee ann@example.com. Sign in at http://localhost:3000/sign-in';
const assumed =
  "PUBLIC_URL isn't set, so this address assumes http://localhost:3000. If you open PaperStack on another address, sign in there instead.";
const alreadyDone =
  'Setup was already completed on this server. Invite more people from Settings → Team.';
const apiNotRunning =
  'the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …';

describe('paperstack setup', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  const logger = new RecordingLogger();
  const env = { LOCAL_DOOR_SOCKET: testDoorSocket() };
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);
  const count = async (table: string) =>
    (await sql(`select count(*)::int as count from ${table}`))[0]?.count;

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri(), env), { logger });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    await sql(emptyDatabaseSql);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  const isDone = async () =>
    ((await (await fetch(`${url}/api/v1/setup`)).json()) as { done: boolean }).done;

  /** Finishes setup as the setup page does, with the code the api logged at boot. */
  const webSetup = (body: Record<string, string>) =>
    fetch(`${url}/api/v1/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, setupCode: api.get(SetupCode).shown }),
    });

  it('sets up from the script form, with the password on standard input and no terminal', async () => {
    const ran = await runCommand(script, env, { stdin: `${password}\n` });

    expect(ran).toEqual({ code: 0, out: [setUp, assumed], err: [] });
    expect(await isDone()).toBe(true);
    await signInAs(url, 'ann@example.com', password);
  });

  it('prints the sign-in address from PUBLIC_URL, with no note, when it is set', async () => {
    const ran = await runCommand(
      script,
      { ...env, PUBLIC_URL: 'https://docs.example.com' },
      { stdin: password },
    );

    expect(ran.out).toEqual([
      'PaperStack is set up: Acme Docs (acme-docs), owner Ann Lee ann@example.com. Sign in at https://docs.example.com/sign-in',
    ]);
  });

  it('prints the setup answer under --json, slug included, with the note on the error output', async () => {
    const ran = await runCommand([...script, '--json'], env, { stdin: `${password}\n` });

    expect(ran.code).toBe(0);
    expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      {
        organization: { id: expect.any(String) as unknown, name: 'Acme Docs', slug: 'acme-docs' },
        owner: { id: expect.any(String) as unknown, name: 'Ann Lee', email: 'ann@example.com' },
      },
    ]);
    expect(ran.err).toEqual([assumed]);
  });

  it('asks each value at a terminal, the password hidden and twice, asking again after a bad one', async () => {
    const ran = await runCommand(['setup'], env, {
      attached: true,
      answers: [
        'Acme Docs',
        'Ann Lee',
        'not an email',
        password,
        'something else entirely',
        'short',
        'short',
        'ann@example.com',
        password,
        password,
      ],
    });

    expect(ran).toEqual({
      code: 0,
      out: [setUp, assumed],
      err: [
        'Organization name: ',
        'Your name: ',
        'Email: ',
        'Password: ',
        'Password again: ',
        'The passwords don’t match. Type them again.',
        'Password: ',
        'Password again: ',
        'error: Email: Must be a valid email address.',
        'error: Password: Must be at least 12 characters.',
        'Email: ',
        'Password: ',
        'Password again: ',
      ],
    });
    await signInAs(url, 'ann@example.com', password);
  });

  it('asks only for what the flags leave out', async () => {
    const ran = await runCommand(
      ['setup', '--organization', 'Acme Docs', '--name', 'Ann Lee'],
      env,
      {
        attached: true,
        answers: ['ann@example.com', password, password],
      },
    );

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual(['Email: ', 'Password: ', 'Password again: ']);
  });

  it('under --json at a terminal still asks again after a bad value', async () => {
    const ran = await runCommand(
      ['setup', '--organization', 'Acme Docs', '--name', 'Ann Lee', '--email', 'nope', '--json'],
      env,
      { attached: true, answers: [password, password, 'ann@example.com'] },
    );

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([
      'Password: ',
      'Password again: ',
      'error: Email: Must be a valid email address.',
      'Email: ',
      assumed,
    ]);
    expect(JSON.parse(ran.out[0] ?? '')).toMatchObject({ organization: { slug: 'acme-docs' } });
  });

  it('on Ctrl+C at a question cancels with nothing changed', async () => {
    expect(
      await runCommand(['setup'], env, { attached: true, answers: ['Acme Docs', ctrlC] }),
    ).toEqual({
      code: 1,
      out: [],
      err: ['Organization name: ', 'Your name: ', 'Cancelled. Nothing changed.'],
    });
    expect(await isDone()).toBe(false);
  });

  it('with no terminal, refuses at once naming each missing flag, and changes nothing', async () => {
    const detail =
      'paperstack setup asks for what is missing, and no terminal is attached to answer. Add --email <email> and --password-stdin.';

    expect(await runCommand(script.slice(0, 5), env)).toEqual({
      code: 2,
      out: [],
      err: [`error: ${detail}`],
    });
    expect((await runCommand([...script.slice(0, 5), '--json'], env)).err).toEqual([
      JSON.stringify({ code: 'needs_terminal', detail }),
    ]);
    expect(await isDone()).toBe(false);
  });

  it('in script form, prints the setup page’s reason for a bad value and exits 1', async () => {
    const ran = await runCommand(script, env, { stdin: 'ANN@example.com' });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: ['error: Password: Must not be the same as the email.'],
    });
    const json = await runCommand([...script, '--json'], env, { stdin: 'ANN@example.com' });
    expect(json.code).toBe(1);
    expect(json.out).toEqual([]);
    expect(JSON.parse(json.err[0] ?? '')).toMatchObject({
      code: 'validation_failed',
      errors: [{ field: 'password', message: 'Must not be the same as the email.' }],
    });
    expect(await isDone()).toBe(false);
  });

  it('is refused with setup_already_done once setup is done, and changes nothing', async () => {
    await runCommand(script, env, { stdin: password });

    const again = await runCommand(
      [
        'setup',
        '--organization',
        'Other',
        '--name',
        'Bo Chen',
        '--email',
        'bo@example.com',
        '--password-stdin',
      ],
      env,
      { stdin: password },
    );

    expect(again).toEqual({ code: 1, out: [], err: [`error: ${alreadyDone}`] });
    const json = await runCommand([...script, '--json'], env, { stdin: password });
    expect(json.code).toBe(1);
    expect(JSON.parse(json.err[0] ?? '')).toMatchObject({ code: 'setup_already_done' });
    expect(await count('organizations')).toBe(1);
    expect(await count('users')).toBe(1);
    expect(await count('audit_entries')).toBe(1);
  });

  it('asks nothing once setup is done: it is refused before the first question', async () => {
    await runCommand(script, env, { stdin: password });

    expect(await runCommand(['setup'], env, { attached: true })).toEqual({
      code: 1,
      out: [],
      err: [`error: ${alreadyDone}`],
    });
  });

  it('gives the same organization, slug, unverified Owner and entry as the setup page, apart from the mark', async () => {
    const inputs = {
      organizationName: 'Acme Docs',
      ownerName: 'Ann Lee',
      email: 'ann@example.com',
      password,
    };
    const made = async () => {
      const cookie = await signInAs(url, inputs.email, password);
      const entry = (await readAuditLog(url, cookie)).find(
        ({ activity }) => activity === 'organization.set_up',
      );
      const organization = await sql('select name, slug from organizations');
      const owner = await sql('select name, email, verified_at from users');
      const memberships = await sql('select role from memberships');
      // Ids and times differ; where it came from is the mark's business.
      const {
        id,
        happenedAt,
        doer,
        subject,
        fromCommandLine,
        ip,
        userAgent,
        browser,
        os,
        ...rest
      } = entry as unknown as Record<string, Record<string, unknown>>;
      return {
        organization,
        owner,
        memberships,
        entry: { ...rest, doer: { ...doer, userId: 'the owner' }, subject: { ...subject, id: '' } },
        from: { fromCommandLine, ip, userAgent, browser, os },
        ids: [id, happenedAt],
      };
    };
    await runCommand(script, env, { stdin: password });
    const byCommand = await made();
    await sql(emptyDatabaseSql);
    expect((await webSetup(inputs)).status).toBe(201);
    const byWeb = await made();

    expect(byCommand.owner).toEqual([
      { name: 'Ann Lee', email: 'ann@example.com', verified_at: null },
    ]);
    expect(byCommand.entry).toEqual(byWeb.entry);
    expect(byCommand.entry).toMatchObject({ activity: 'organization.set_up' });
    expect([byCommand.organization, byCommand.memberships]).toEqual([
      byWeb.organization,
      byWeb.memberships,
    ]);
    expect(byCommand.owner).toEqual(byWeb.owner);
    expect(byCommand.from).toEqual({
      fromCommandLine: true,
      ip: null,
      userAgent: null,
      browser: null,
      os: null,
    });
    expect(byWeb.from.fromCommandLine).toBe(false);
  });

  it('leaves the setup page to say setup is already done', async () => {
    await runCommand(script, env, { stdin: password });

    const response = await webSetup({
      organizationName: 'Other',
      ownerName: 'Bo Chen',
      email: 'bo@example.com',
      password,
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'setup_already_done' });
  });

  it('never shows the password: not in its arguments, its output or the api log', async () => {
    const ran = await runCommand(script, env, { stdin: password });
    const refused = await runCommand(script, env, { stdin: password });

    const seen = [...script, ...ran.out, ...ran.err, ...refused.out, ...refused.err].join('\n');
    expect(seen).not.toContain(password);
    expect(logger.entries.map(({ message }) => message).join('\n')).not.toContain(password);
  });

  it('refuses the setup without a code on the web port, changing nothing', async () => {
    const response = await fetch(`${url}/api/v1/setup/from-server`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        organizationName: 'Acme Docs',
        ownerName: 'Ann Lee',
        email: 'ann@example.com',
        password,
      }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'not_allowed' });
    expect(await isDone()).toBe(false);
  });

  it('with no api listening, says to start the api before asking anything', async () => {
    const nowhere = { LOCAL_DOOR_SOCKET: testDoorSocket() };

    expect(await runCommand(['setup'], nowhere, { attached: true })).toEqual({
      code: 1,
      out: [],
      err: [`error: ${apiNotRunning}`],
    });
  });

  it('has its own help: the setup page it matches, that it needs no --as, each flag and a script example', async () => {
    const ran = await runCommand(['setup', '--help'], env);

    expect(ran.code).toBe(0);
    expect(ran.out).toEqual(
      expect.arrayContaining([
        'Same as the setup page.',
        'Needs no --as: there is nobody yet. The new Owner is named as the doer in the audit log.',
        expect.stringMatching(/^ {2}--organization <name> +/) as unknown,
        expect.stringMatching(/^ {2}--name <name> +/) as unknown,
        expect.stringMatching(/^ {2}--email <email> +/) as unknown,
        expect.stringMatching(/^ {2}--password-stdin +/) as unknown,
        expect.stringContaining('--password-stdin --json') as unknown,
      ]),
    );
    expect(ran.out.filter((line) => line.includes('--as'))).toHaveLength(1);
  });
});
