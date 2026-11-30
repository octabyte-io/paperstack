import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askDoor } from '../cli/door-client.js';
import { bearer } from '../testing/access-tokens.js';
import { emptyAuditLog } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { putFailedFileText, putFileText } from '../testing/file-texts.js';
import { calls, goodBody, type Sent, walk } from '../testing/recording-walk-calls.js';
import type { Call, Params } from '../testing/walk-calls.js';
import { newPluginVersionTakenIn } from '../testing/plugin-walk-calls.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { addSettingsCheck } from '../testing/settings-check-plugin.js';
import { addChores } from '../testing/job-plugins.js';
import { addGreeter } from '../testing/call-plugins.js';
import { addExtensionPointsCheck } from '../testing/extension-points-plugin.js';
import { startTestWorker } from '../testing/test-worker.js';
import type { RunningWorker } from '../start-worker.js';
import { expectEventsOfEntries, sentEvents, WalkSends } from '../testing/walk-events.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { SteppingClock } from '../testing/test-clock.js';
import { multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { RouteList } from '../api-pattern/routes.js';
import { needsRecordingLabel, RecordingLabels } from './records.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** The calls made on the web port: one through the local-only door has no browser and no limit. */
const webCalls = calls.filter(([, ways]) => !ways.some(({ throughDoor }) => throughDoor));

/** The calls the CSRF check covers: a read (GET) is never refused as cross-site. */
const changing = webCalls.filter(([route]) => !route.startsWith('GET '));

const unknownId = '01900000-0000-7000-8000-000000000000';

describe('the recording walk', () => {
  let mailpit: TestMailpit;
  let harness: Harness;
  /** A second api, for setup: each call empties its install first. */
  let notSetUp: Harness;
  /**
   * The api again, letting a signed-in user only 1 request a minute (10 uploads at once), and
   * each IP only 1 signed out.
   */
  let limited: Harness;
  const clock = new SteppingClock();
  let viewerCookie: string;
  let labels: Map<string, readonly string[]>;
  /** Every endpoint of the running api, as `METHOD /path`. */
  let routes: string[];
  /** Every activity written and event sent by the walk's successful calls. */
  const seen = new WalkSends();
  const plugins = TestPluginsFolder.make();
  let worker: RunningWorker;

  beforeAll(async () => {
    await plugins.addHello();
    await addSettingsCheck(plugins);
    await addChores(plugins);
    await addGreeter(plugins);
    await addExtensionPointsCheck(plugins);
    mailpit = await startTestMailpit();
    [harness, notSetUp, limited] = await Promise.all([
      // Email set up, so that an invite can be resent; Hello in the plugins folder, so that it
      // can be installed.
      startUploadHarness({
        env: {
          SMTP_HOST: mailpit.smtp.host,
          SMTP_PORT: String(mailpit.smtp.port),
          SMTP_SECURITY: 'none',
          SMTP_FROM_ADDRESS: 'paperstack@example.com',
          PUBLIC_URL: 'https://docs.example.com',
          PLUGINS_PATH: plugins.path,
        },
      }),
      startUploadHarness(),
      startUploadHarness({
        clock,
        env: {
          RATE_LIMIT_PER_MINUTE: '1',
          RATE_LIMIT_UPLOADS_PER_MINUTE: '1',
          RATE_LIMIT_SIGNED_OUT_PER_MINUTE: '1',
        },
      }),
    ]);
    // The worker runs the plugins' hooks, and nothing else that would race the walk's resets.
    worker = await startTestWorker({
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      queuePrefix: harness.queuePrefix,
      takesNoJobs: true,
      handlers: [],
      env: { PLUGINS_PATH: plugins.path },
    });
    viewerCookie = await signIn(
      harness.url,
      await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer'),
    );
    labels = harness.api.get(RecordingLabels).byRoute();
    routes = harness.api
      .get(RouteList)
      .all()
      .map(({ route }) => route);
  });

  afterAll(async () => {
    await worker.close();
    await Promise.all([harness.stop(), notSetUp.stop(), limited.stop()]);
    await mailpit.stop();
  });

  /** The api `walked` is called on. */
  const apiOf = (walked: Call) => (walked.notSetUp ? notSetUp : harness);

  /**
   * Calls `route` as `cookie`'s holder (the one in `params` if any; signed out for a public
   * endpoint), its parameters filled from `params`, and answers its status and problem code; on `on` (`walked`'s api unless given),
   * with `headers` added.
   */
  async function answer(
    walked: Call,
    route: string,
    params: Params,
    cookie: string,
    sent: Sent,
    { on = apiOf(walked), headers = {} }: { on?: Harness; headers?: Record<string, string> } = {},
  ) {
    const [method = '', path = ''] = route.split(' ');
    if (walked.throughDoor) {
      const through = await askDoor(on.commandEnv, method, path.replace(/^\/api\/v1/u, ''), {
        body: sent.json,
      });
      return { status: through.status, code: (through.body as { code?: string } | null)?.code };
    }
    const form = sent.parts && multipart(sent.parts);
    const query = Object.entries(walked.queryOf?.(params) ?? {}).filter(
      (pair): pair is [string, string] => pair[1] !== undefined,
    );
    const search = query.length > 0 ? `?${new URLSearchParams(query).toString()}` : '';
    const response = await fetch(
      `${on.url}${path.replace(/:(\w+)/gu, (_, name: string) => params[name] ?? '')}${search}`,
      {
        method,
        headers: {
          ...(!walked.signedOut &&
            (params.pluginToken === undefined
              ? { cookie: params.cookie ?? cookie }
              : bearer(params.pluginToken))),
          'content-type': form?.contentType ?? 'application/json',
          ...headers,
        },
        body: form?.body ?? (sent.json === undefined ? undefined : JSON.stringify(sent.json)),
      },
    );
    const text = await response.text();
    const code = text.startsWith('{') ? (JSON.parse(text) as { code?: string }).code : undefined;
    return { status: response.status, code };
  }

  const call = async (walked: Call, route: string, params: Params, cookie: string, sent: Sent) =>
    (await answer(walked, route, params, cookie, sent)).status;

  /**
   * Starts `on` (`walked`'s api unless given) afresh and makes what `walked` needs, then empties
   * the audit log of what making it wrote, then makes what emptying it would remove.
   */
  async function prepared(walked: Call, on = apiOf(walked)): Promise<Params> {
    await on.reset();
    const params = (await walked.prepare?.(on)) ?? {};
    await emptyAuditLog(on.databaseUrl);
    return { ...params, ...(await walked.ready?.(on, params)) };
  }

  const written = async (on: Harness) =>
    (await on.sql('select activity from audit_entries order by activity')).map(({ activity }) =>
      String(activity),
    );

  const sent = (on: Harness) => sentEvents(on.sql);

  /** The activities of the entries marked as made on the server's command line. */
  const fromCommandLine = async (on: Harness) =>
    (await on.sql('select activity from audit_entries where from_command_line')).map(
      ({ activity }) => String(activity),
    );

  it('walks every endpoint of the running api that changes something, and every download', () => {
    const missing = routes.filter((route) => needsRecordingLabel(route) && !(route in walk));

    expect(missing).toEqual([]);
    expect(routes.filter(needsRecordingLabel).length).toBeGreaterThan(50);
  });

  it('walks exactly the endpoints that carry a label', () => {
    expect([...labels.keys()].sort()).toEqual(Object.keys(walk).sort());
  });

  it.each(calls)('%s writes exactly what its label names', async (route, ways) => {
    const statuses: number[] = [];
    const activities: string[] = [];
    for (const walked of ways) {
      const params = await prepared(walked);
      statuses.push(await call(walked, route, params, harness.cookie, goodBody(walked, params)));
      activities.push(...(await written(apiOf(walked))));
      // Nothing done through the web, an access token or a plugin token is from the command line;
      // everything done through the local-only door is.
      expect(await fromCommandLine(apiOf(walked))).toEqual(
        walked.throughDoor ? await written(apiOf(walked)) : [],
      );
      await expectEventsOfEntries(apiOf(walked).sql, seen);
      await walked.saved?.(apiOf(walked), params);
    }

    expect(statuses.map((status) => (status < 300 ? 'success' : status))).toEqual(
      ways.map(({ answers }) => answers ?? 'success'),
    );
    // Bulk work writes an activity many times; the label names each once.
    expect([...new Set(activities)].sort()).toEqual([...(labels.get(route) ?? [])].sort());
  });

  it('takes in a new plugin version at api start, writing and sending what it should', async () => {
    expect((await newPluginVersionTakenIn(plugins.path, seen)).sort()).toEqual([
      'plugin.scopes_dropped',
      'plugin.settings_changed',
      'plugin.version_changed',
    ]);
  });

  it('saves a file text, and gives up on one, in the worker, writing and sending what it should', async () => {
    await harness.reset();
    await addDocuments(harness.databaseUrl, harness.owner, 2);
    const [read, failed] = await harness.sql('select id::text from document_versions order by id');
    await emptyAuditLog(harness.databaseUrl);

    await putFileText(harness.databaseUrl, String(read?.id), 'Plumber invoice');
    await putFailedFileText(harness.databaseUrl, String(failed?.id));

    await expectEventsOfEntries(harness.sql, seen);
    expect(await written(harness)).toEqual(['version.text_read', 'version.text_read']);
  });

  // Runs after every call above: the catalogue never promises an event nothing sends.
  it('sent every event still catalogued, and wrote every activity that sends one', () => {
    expect(seen.missing()).toEqual([]);
  });

  it.each(calls)('%s writes nothing when refused', async (route, ways) => {
    for (const walked of ways) {
      const params = await prepared(walked);
      const good = goodBody(walked, params);
      const roleChecked = !walked.viewerMay && !walked.signedOut;
      // A call only for plugin tokens is made by the Viewer in person instead, refused outright.
      const asPerson = Object.fromEntries(
        Object.entries(params).filter(([name]) => name !== 'pluginToken'),
      );
      const refusals = [
        ...(roleChecked
          ? [await call(walked, route, walked.asPlugin ? asPerson : params, viewerCookie, good)]
          : []),
        ...(route.includes(':id')
          ? [await call(walked, route, { ...params, id: unknownId }, harness.cookie, good)]
          : []),
        ...(walked.badBody === undefined
          ? []
          : [await call(walked, route, params, harness.cookie, { json: walked.badBody })]),
      ];

      expect(refusals).toEqual([
        ...(roleChecked ? [403] : []),
        ...(route.includes(':id') ? [404] : []),
        ...(walked.badBody === undefined ? [] : [400]),
      ]);
      expect(await written(apiOf(walked))).toEqual([]);
      expect(await sent(apiOf(walked))).toEqual([]);
    }
  });

  it.each(changing)(
    '%s writes nothing when refused as cross-site (csrf_rejected)',
    async (route, ways) => {
      for (const walked of ways) {
        const params = await prepared(walked);

        const refused = await answer(
          walked,
          route,
          params,
          harness.cookie,
          goodBody(walked, params),
          { headers: { 'sec-fetch-site': 'cross-site' } },
        );

        expect(refused).toEqual({ status: 403, code: 'csrf_rejected' });
        expect(await written(apiOf(walked))).toEqual([]);
        expect(await sent(apiOf(walked))).toEqual([]);
      }
    },
  );

  it.each(webCalls)(
    '%s writes nothing when the flood limit refuses it (rate_limited)',
    async (route, ways) => {
      for (const walked of ways) {
        // Making what the call needs goes through the api, so the clock moves on as it does.
        // Setup's own making would empty this api's install; refused, it needs nothing made.
        clock.stepping = true;
        const params = walked.notSetUp ? {} : await prepared(walked, limited);
        clock.stepping = false;
        // An hour on, the buckets are full again; calls that change nothing (an unknown id, a bad
        // body, a missing query) then use up this endpoint's one.
        clock.set(new Date(clock.now().getTime() + 60 * 60 * 1000));
        const drain: [Params, Sent] = route.includes(':id')
          ? [{ ...params, id: unknownId }, goodBody(walked, params)]
          : [
              walked.queryOf ? {} : params,
              // A download changes nothing, so it drains as it is.
              route.startsWith('GET ') ? {} : { json: walked.badBody ?? {} },
            ];
        let drained = { status: 0 };
        for (let tries = 0; drained.status !== 429 && tries < 20; tries++) {
          drained = await answer(walked, route, drain[0], limited.cookie, drain[1], {
            on: limited,
          });
        }
        await emptyAuditLog(limited.databaseUrl);

        const refused = await answer(
          walked,
          route,
          params,
          limited.cookie,
          goodBody(walked, params),
          { on: limited },
        );

        expect(refused).toEqual({ status: 429, code: 'rate_limited' });
        expect(await written(limited)).toEqual([]);
        expect(await sent(limited)).toEqual([]);
      }
    },
  );

  it('writes nothing for a sign-in the brake refuses (too_many_attempts) before its password is checked', async () => {
    await harness.reset();
    const signIn = (password: string) =>
      answer({ signedOut: true }, 'POST /api/v1/session', {}, '', {
        json: { email: harness.owner.email, password },
      });
    for (let i = 0; i < 5; i++) expect((await signIn(`wrong guess ${String(i)}`)).status).toBe(401);
    const before = await written(harness);

    const refused = await signIn(harness.owner.password);

    expect(refused).toEqual({ status: 429, code: 'too_many_attempts' });
    expect(await written(harness)).toEqual(before);
  });
});
