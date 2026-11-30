import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { holdOffThroughDoor, restartThroughDoor } from '../cli/door-client.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv, testDoorSocket } from '../testing/test-api-env.js';
import { addOwner, signInAs } from '../testing/users.js';
import { PROCESS_EXIT } from './restart.js';

// The two door operations `paperstack restore` uses (ADR 0151): holding the api off while it
// works, for as long as it stays connected, and asking the api to restart itself at the end.

const beingRestored = {
  status: 503,
  code: 'being_restored',
  detail: 'PaperStack is being restored. Try again in a few minutes.',
};

describe('holding the api off for a restore', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let cookie: string;
  let token: string;
  const exits: number[] = [];
  const env = { LOCAL_DOOR_SOCKET: testDoorSocket() };
  const lifts: (() => void)[] = [];

  /** What `path` answers on the web port (with `headers`): its status, and its code when refused. */
  async function answer(path: string, headers: Record<string, string> = {}) {
    const response = await fetch(`${url}${path}`, { headers });
    const { code, detail } = (await response.json()) as { code?: string; detail?: string };
    return response.ok ? { status: response.status } : { status: response.status, code, detail };
  }

  /** What a person, an access token and a signed-out visitor get from the api now. */
  const everyone = async () => [
    await answer('/api/v1/me', { cookie }),
    await answer('/api/v1/documents', bearer(token)),
    await answer('/api/v1/setup'),
  ];

  const normally = [{ status: 200 }, { status: 200 }, { status: 200 }];

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri(), env), {
      logger: new RecordingLogger(),
      createApp: swapProviders({
        provide: PROCESS_EXIT,
        useValue: (code: number) => exits.push(code),
      }),
    });
    url = await api.getUrl();
    const owner = await addOwner(database.getConnectionUri());
    cookie = await signInAs(url, owner.email, owner.password);
    token = (await addAccessToken(database.getConnectionUri(), owner.membershipId)).token;
  });

  afterEach(async () => {
    for (const lift of lifts.splice(0)) lift();
    await expect.poll(everyone, { timeout: 2000, interval: 20 }).toEqual(normally);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  /** Holds the api off through the door, lifted after the test unless the test lifts it. */
  async function holdOff() {
    const held = await holdOffThroughDoor(env);
    lifts.push(() => {
      held.lift();
    });
    return held;
  }

  it('answers people, access tokens and signed-out visitors “being restored” while held off', async () => {
    expect(await everyone()).toEqual(normally);

    await holdOff();

    expect(await everyone()).toEqual([beingRestored, beingRestored, beingRestored]);
  });

  it('keeps answering the health and readiness checks, so Compose leaves the api running', async () => {
    await holdOff();

    expect(await answer('/api/health')).toEqual({ status: 200 });
    expect(await answer('/api/ready')).toEqual({ status: 200 });
  });

  it('goes back to normal at once when the command lets go', async () => {
    const held = await holdOff();

    held.lift();

    await expect.poll(everyone, { timeout: 2000, interval: 20 }).toEqual(normally);
  });

  it('goes back to normal by itself when the command holding it off dies', async () => {
    // A command of its own that holds the api off, then is killed without a chance to let go.
    const command = spawn(
      process.execPath,
      [
        '-e',
        `const sent = require('node:http').request(
           { socketPath: process.argv[1], method: 'POST', path: '/door/hold-off' },
           (response) => response.once('data', () => console.log('held')),
         );
         sent.end();`,
        env.LOCAL_DOOR_SOCKET,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await once(command.stdout, 'data');
    expect((await everyone())[0]).toEqual(beingRestored);

    command.kill('SIGKILL');

    await expect.poll(everyone, { timeout: 2000, interval: 20 }).toEqual(normally);
  });

  it('stays held off until every command holding it off lets go', async () => {
    const first = await holdOff();
    await holdOff();

    first.lift();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect((await everyone())[0]).toEqual(beingRestored);
  });

  it('can’t be held off from the web port', async () => {
    const response = await fetch(`${url}/door/hold-off`, { method: 'POST' });
    await response.body?.cancel();

    expect(response.status).toBe(404);
    expect(await everyone()).toEqual(normally);
  });

  it('restarts on purpose when asked through the door, even while held off, once the command that asked lets go', async () => {
    await holdOff();

    const restarting = await restartThroughDoor(env);
    // The command still prints and ends before the api's container stops.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(exits).toEqual([]);
    restarting.go();

    await expect.poll(() => exits, { timeout: 2000, interval: 20 }).toEqual([0]);
  });

  it('can’t be asked to restart from the web port', async () => {
    const response = await fetch(`${url}/door/restart`, { method: 'POST' });
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(response.status).toBe(404);
    expect(exits).toEqual([0]);
  });

  it('with no api listening on the door, says the api isn’t running', async () => {
    const nowhere = { LOCAL_DOOR_SOCKET: testDoorSocket() };

    await expect(holdOffThroughDoor(nowhere)).rejects.toMatchObject({ code: 'api_not_running' });
    await expect(restartThroughDoor(nowhere)).rejects.toMatchObject({ code: 'api_not_running' });
  });
});
