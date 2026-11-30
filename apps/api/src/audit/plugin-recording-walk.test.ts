import { Reflector } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refusesPlugins } from '../api-pattern/not-for-plugins.js';
import { RouteList } from '../api-pattern/routes.js';
import { anyRoleKey, type Action, needsKey } from '../roles/actions.js';
import { scopeOf } from '../roles/scopes.js';
import { bearer } from '../testing/access-tokens.js';
import { emptyAuditLog } from '../testing/audit.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { calls, goodBody, type Sent } from '../testing/recording-walk-calls.js';
import { multipart, startUploadHarness } from '../testing/upload-harness.js';
import type { Call, Params } from '../testing/walk-calls.js';
import { expectEventsOfEntries, WalkSends } from '../testing/walk-events.js';
import { RecordingLabels } from './records.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const unknownId = '01900000-0000-7000-8000-000000000000';

/** The ways of calling each endpoint a signed-in caller can make: never signing out, never setup. */
const signedInCalls = calls
  .map(([route, ways]) => [route, ways.filter((way) => !way.signedOut && !way.notSetUp)] as const)
  .filter(([, ways]) => ways.length > 0);

/** Who the saved entries and events name as their doer, each different one once, as SQL. */
const doerColumns = {
  entries: `select distinct doer_kind, doer_user_id, doer_name, doer_email, doer_plugin_name,
                   doer_plugin_version, ip is not null as has_ip,
                   user_agent is not null as has_user_agent, access_token_id, through_plugin
            from audit_entries`,
  events: 'select distinct doer_kind, doer_user_id, doer_plugin_name from events',
};

/** How a walk calls as the plugin, and who its entries and events then name. */
interface WalkedAs {
  title: string;
  /** A person's call through a plugin's screen, which a call only for plugin tokens refuses. */
  throughScreen?: true;
  /** The headers a call carries, with the plugin's token (unused through a screen). */
  headers: (harness: Harness, token: string) => Record<string, string>;
  /** The one doer row of the entries, and of the events. */
  doers: (harness: Harness) => {
    entries: Record<string, unknown>;
    events: Record<string, unknown>;
  };
}

// The recording walk's plugin half, walked twice. As a plugin token, every call it can make writes
// exactly the entries a person's does, with the plugin as the doer (ADR 0076). Through a plugin's
// screen, the same calls write the same entries with the person as the doer, naming the plugin they
// came through, never as the plugin's own (ADR 0091). Every other call is refused outright and
// writes nothing.
const walkedAs: WalkedAs[] = [
  {
    title: 'as a plugin holding every scope',
    headers: (_, token) => bearer(token),
    doers: () => ({
      entries: {
        doer_kind: 'plugin',
        doer_user_id: null,
        doer_name: 'Robot',
        doer_email: null,
        doer_plugin_name: 'robot',
        doer_plugin_version: '1.2.0',
        has_ip: false,
        has_user_agent: false,
        access_token_id: null,
        through_plugin: null,
      },
      events: { doer_kind: 'plugin', doer_user_id: null, doer_plugin_name: 'robot' },
    }),
  },
  {
    title: 'through the screen of a plugin holding every scope, as the Owner',
    throughScreen: true,
    headers: (harness) => ({ cookie: harness.cookie, 'paperstack-plugin': 'robot' }),
    doers: (harness) => ({
      entries: {
        doer_kind: 'person',
        doer_user_id: harness.owner.userId,
        doer_name: 'Ann Lee',
        doer_email: expect.any(String),
        doer_plugin_name: null,
        doer_plugin_version: null,
        has_ip: true,
        has_user_agent: true,
        access_token_id: null,
        through_plugin: 'robot',
      },
      events: { doer_kind: 'person', doer_user_id: harness.owner.userId, doer_plugin_name: null },
    }),
  },
];

describe.each(walkedAs)('the recording walk, $title', (as) => {
  let harness: Harness;
  let labels: Map<string, readonly string[]>;
  /** The endpoints a plugin token may call: public ones whose action a scope gives, or any role's, unless they refuse plugins. */
  let pluginMay: Set<string>;
  const seen = new WalkSends();
  const plugins = TestPluginsFolder.make();

  beforeAll(async () => {
    await plugins.addHello();
    await plugins.add('robot', { manifest: testManifest('robot', { displayName: 'Robot' }) });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: plugins.path } });
    labels = harness.api.get(RecordingLabels).byRoute();
    const reflector = harness.api.get(Reflector);
    pluginMay = new Set(
      harness.api
        .get(RouteList)
        .all()
        .filter(({ targets }) => {
          // Internal endpoints and those about the person calling refuse every plugin.
          if (refusesPlugins(reflector, targets)) return false;
          if (reflector.getAllAndOverride<boolean | undefined>(anyRoleKey, targets)) return true;
          const needs = reflector.getAllAndOverride<Action | undefined>(needsKey, targets);
          return needs !== undefined && scopeOf(needs) !== undefined;
        })
        .map(({ route }) => route),
    );
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Calls `route` as the plugin with `token`, its parameters filled from `params`: status and problem code. */
  async function answer(walked: Call, route: string, params: Params, token: string, sent: Sent) {
    const [method = '', path = ''] = route.split(' ');
    const form = sent.parts && multipart(sent.parts);
    const query = Object.entries(walked.queryOf?.(params) ?? {}).filter(
      (pair): pair is [string, string] => pair[1] !== undefined,
    );
    const search = query.length > 0 ? `?${new URLSearchParams(query).toString()}` : '';
    const response = await fetch(
      `${harness.url}${path.replace(/:(\w+)/gu, (_, name: string) => params[name] ?? '')}${search}`,
      {
        method,
        headers: {
          ...as.headers(harness, token),
          'content-type': form?.contentType ?? 'application/json',
        },
        body: form?.body ?? (sent.json === undefined ? undefined : JSON.stringify(sent.json)),
      },
    );
    const text = await response.text();
    const code = text.startsWith('{') ? (JSON.parse(text) as { code?: string }).code : undefined;
    return { status: response.status, code };
  }

  /**
   * Starts afresh, makes what `walked` needs, empties the audit log of what making it wrote, then
   * makes what emptying it would remove.
   */
  async function prepared(walked: Call): Promise<Params> {
    await harness.reset();
    const params = (await walked.prepare?.(harness)) ?? {};
    await emptyAuditLog(harness.databaseUrl);
    return { ...params, ...(await walked.ready?.(harness, params)) };
  }

  /** Who the saved entries and events name as their doer, each different one once. */
  const doers = async () => ({
    entries: await harness.sql(doerColumns.entries),
    events: await harness.sql(doerColumns.events),
  });

  /** What `found` (as {@link doers} answers) should be: the one doer, when anything was saved. */
  const asExpected = (found: { entries: unknown[]; events: unknown[] }) => {
    const { entries, events } = as.doers(harness);
    return {
      entries: found.entries.length === 0 ? [] : [entries],
      events: found.events.length === 0 ? [] : [events],
    };
  };

  /** Whether the organization holds a limited folder or document. */
  const holdsLimited = async () => {
    const [row] = await harness.sql(
      `select exists (select 1 from folders where limited)
           or exists (select 1 from documents where limited) as limited`,
    );
    return row?.limited === true;
  };

  const written = async () =>
    (await harness.sql('select activity from audit_entries')).map(({ activity }) =>
      String(activity),
    );

  it.each(signedInCalls)(
    '%s writes what its label names, by the doer it should, or is refused outright',
    async (route, ways) => {
      const activities: string[] = [];
      let succeeded = 0;
      for (const walked of ways) {
        if (!pluginMay.has(route)) {
          await harness.reset();
          const token = await addPluginToken(harness);
          const unknown = new Proxy({}, { get: () => unknownId }) as Params;

          const sent = route.startsWith('GET ') ? {} : { json: {} };
          expect(await answer(walked, route, unknown, token, sent)).toEqual({
            status: 403,
            code: 'not_for_plugins',
          });
          expect(await written()).toEqual([]);
          continue;
        }
        const params = await prepared(walked);
        const token = await addPluginToken(harness, { name: 'robot', version: '1.2.0' });

        const done = await answer(walked, route, params, token, goodBody(walked, params));

        if (done.status >= 300 && walked.asPlugin && as.throughScreen) {
          // Only for plugin tokens: a person's call through a screen is refused outright.
          expect(done).toEqual({ status: 403, code: 'plugin_only' });
          expect(await written()).toEqual([]);
          continue;
        }
        if (done.status >= 300) {
          // A way aimed at something limited, which a plugin never sees (ADR 0061).
          expect([done.code, await holdsLimited()]).toEqual([
            expect.stringMatching(/_not_found$/u),
            true,
          ]);
          expect(await written()).toEqual([]);
          continue;
        }
        succeeded += 1;
        activities.push(...(await written()));
        await expectEventsOfEntries(harness.sql, seen);
        expect(await doers()).toEqual(asExpected(await doers()));
      }
      if (!pluginMay.has(route)) return;
      const label = [...(labels.get(route) ?? [])].sort();
      if (succeeded === ways.length) expect([...new Set(activities)].sort()).toEqual(label);
      else expect(activities.filter((activity) => !label.includes(activity))).toEqual([]);
    },
  );
});
