import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addAccessToken, bearer, type TestAccessToken } from '../testing/access-tokens.js';
import { addGreeter } from '../testing/call-plugins.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// A person's requests through plugin screens (ADR 0091) share one flood count of their own, with a
// person's numbers, apart from their browser count and their access tokens' count.

const start = new Date('2026-05-04T10:00:00.000Z').getTime();

describe('the flood limit, through plugin screens', () => {
  const folder = TestPluginsFolder.make();
  const clock = new TestClock();
  const logger = new RecordingLogger();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let annsToken: TestAccessToken;
  let boCookie: string;
  let hour = 0;

  beforeAll(async () => {
    await addGreeter(folder, 'word-count');
    await addGreeter(folder, 'tally');
    clock.set(new Date(start));
    harness = await startUploadHarness({
      clock,
      logger,
      // General: 3 a minute.
      env: { PLUGINS_PATH: folder.path, RATE_LIMIT_PER_MINUTE: '3' },
    });
    await addPluginToken(harness, { name: 'word-count' });
    await addPluginToken(harness, { name: 'tally' });
    annsToken = await addAccessToken(harness.databaseUrl, harness.owner.membershipId);
    const bo = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    boCookie = await signIn(harness.url, bo);
  });

  beforeEach(() => {
    // Every test starts an hour on, when every bucket is full again.
    hour += 1;
    clock.set(new Date(start + hour * 60 * 60 * 1000));
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The statuses of `times` document lists sent with `headers`, one after the other. */
  async function lists(times: number, headers: Record<string, string>): Promise<number[]> {
    const statuses: number[] = [];
    for (let i = 0; i < times; i++) {
      const response = await fetch(`${harness.url}/api/v1/documents`, { headers });
      await response.text();
      statuses.push(response.status);
    }
    return statuses;
  }

  const browser = (cookie = harness.cookie) => ({ cookie });
  const screen = (plugin: string, cookie = harness.cookie) => ({
    cookie,
    'paperstack-plugin': plugin,
  });

  it("gives a person's plugin screens their own count: using it up leaves their browser and tokens alone", async () => {
    expect(await lists(4, screen('word-count'))).toEqual([200, 200, 200, 429]);

    expect(await lists(3, browser())).toEqual([200, 200, 200]);
    expect(await lists(3, bearer(annsToken.token))).toEqual([200, 200, 200]);
  });

  it("leaves a person's plugin screens alone when their browser and tokens use up their counts", async () => {
    expect(await lists(4, browser())).toEqual([200, 200, 200, 429]);
    expect(await lists(4, bearer(annsToken.token))).toEqual([200, 200, 200, 429]);

    expect(await lists(3, screen('word-count'))).toEqual([200, 200, 200]);
  });

  it("shares one count among a person's plugin screens, leaving another person's alone", async () => {
    expect(await lists(2, screen('word-count'))).toEqual([200, 200]);

    expect(await lists(2, screen('tally'))).toEqual([200, 429]);
    expect(await lists(3, screen('tally', boCookie))).toEqual([200, 200, 200]);
  });

  it('logs a run of refusals once, naming the user and that it is their plugin screens', async () => {
    const before = logger.at('warn').length;
    await lists(5, screen('word-count'));

    expect(logger.at('warn').slice(before)).toEqual([
      `Flood limit: too many requests from user ${harness.owner.userId}'s plugin screens (general); refusing the extra ones`,
    ]);
  });
});
