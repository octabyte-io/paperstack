import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askDoor } from '../cli/door-client.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { runCommand } from '../testing/fake-terminal.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv, testDoorSocket } from '../testing/test-api-env.js';

// The local-only door (ADR 0087) of a real api on a fresh database where setup isn't done yet:
// what it lets in, what it trusts, and its socket file. `cli/plugin-list.test.ts` reads plugins
// through it once setup is done.

const apiNotRunning =
  'the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …';

describe('the local-only door', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  const socket = testDoorSocket();
  const env = { LOCAL_DOOR_SOCKET: socket };

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    // A socket file left behind by an api that stopped without closing it.
    await mkdir(dirname(socket), { recursive: true });
    await writeFile(socket, 'stale');
    api = await startApi(testApiEnv(database.getConnectionUri(), env), {
      logger: new RecordingLogger(),
    });
    url = await api.getUrl();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('opens on a fresh socket file only the app’s user can open, in place of a stale one', async () => {
    const file = await stat(socket);

    expect(file.isSocket()).toBe(true);
    expect(file.mode & 0o777).toBe(0o600);
  });

  it('refuses an operation that isn’t on its list, a public one too', async () => {
    for (const path of ['/me', '/openapi.json', '/audit-entries']) {
      const answer = await askDoor(env, 'GET', path);

      expect(answer.status).toBe(403);
      expect(answer.body).toMatchObject({ code: 'not_allowed' });
    }
  });

  it('trusts only its own socket: a web-port request claiming to come from the command line is not signed in', async () => {
    const response = await fetch(`${url}/api/v1/plugins`, {
      headers: {
        'user-agent': 'paperstack',
        'x-forwarded-for': '127.0.0.1',
        'x-paperstack-door': '1',
        'x-from-command-line': 'true',
        'paperstack-as': 'Ann@Example.com',
      },
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'not_signed_in' });
  });

  it('refuses plugin list before setup is done, sending people to paperstack setup', async () => {
    const detail = 'Setup isn’t done yet. Run paperstack setup first.';

    expect(await runCommand(['plugin', 'list'], env)).toEqual({
      code: 1,
      out: [],
      err: [`error: ${detail}`],
    });
    expect(await runCommand(['plugin', 'list', '--json'], env)).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'setup_not_done', detail })],
    });
  });

  it('with no api listening on the socket, says to start the api and changes nothing', async () => {
    const nowhere = { LOCAL_DOOR_SOCKET: testDoorSocket() };

    expect(await runCommand(['plugin', 'list'], nowhere)).toEqual({
      code: 1,
      out: [],
      err: [`error: ${apiNotRunning}`],
    });
    expect(await runCommand(['plugin', 'list', '--json'], nowhere)).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify({ code: 'api_not_running', detail: apiNotRunning })],
    });
  });

  it('closes with the api, leaving no api to reach', async () => {
    const other = { LOCAL_DOOR_SOCKET: testDoorSocket() };
    const second = await startApi(testApiEnv(database.getConnectionUri(), other), {
      logger: new RecordingLogger(),
    });
    expect((await askDoor(other, 'GET', '/me')).status).toBe(403);

    await second.close();

    expect((await runCommand(['plugin', 'list', '--json'], other)).err).toEqual([
      JSON.stringify({ code: 'api_not_running', detail: apiNotRunning }),
    ]);
  });
});
