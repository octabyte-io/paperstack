// The runtime checks against the real plugin stack: the tiny runtime plugin the plugin SDK's tests
// run in the test environment, here in its own process under the real worker, so the test
// environment's copy of which events a plugin hears, how often it is tried, its hooks, its
// settings, its commands and its job runs can't drift from this one (ADR 0098). Every check shares
// one organization (Acme Docs) with the plugin on; retry waits (of events and job items) are cut to
// 50 milliseconds, doubling.
import { PaperStack } from '@octabyte-io/paperstack-api-client';
import {
  type JobRunSeen,
  type PersonRole,
  runRuntimeChecks,
  runtimePlugin,
} from '@paperstack/shared-checks';
import { afterAll, beforeAll, vi } from 'vitest';
import { addAccessToken } from '../testing/access-tokens.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { callPlugin, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { addPerson, signIn } from '../testing/users.js';

const { name, scopes } = runtimePlugin.manifest;
const folder = TestPluginsFolder.make();
const workerLog = new RecordingLogger();
let stack: PluginStack;
let person: PaperStack;
let otherPlugin: PaperStack;

beforeAll(async () => {
  await folder.add(name, { manifest: runtimePlugin.manifest, code: runtimePlugin.code });
  stack = await startPluginStack({
    folder,
    workerLogger: workerLog,
    deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
  });
  await stepsOn(() => stack).turnOn(name, scopes);
  const { token } = await addAccessToken(stack.databaseUrl, stack.owner.membershipId);
  person = new PaperStack({ url: stack.url, token });
  const otherToken = await addPluginToken(stack, {
    name: 'text-giver',
    scopes: ['documents:write'],
  });
  otherPlugin = new PaperStack({ url: stack.url, token: otherToken });
});

afterAll(async () => {
  await stack.stop();
});

/** Waits until no saved event is still to hand on, to any handler, and no job run is live. */
const settle = () =>
  vi.waitFor(
    async () => {
      const [open] = await stack.sql(
        `select (select count(*) from events where finished_at is null)::int as events,
                (select count(*) from plugin_job_runs where state in ('waiting', 'running'))::int as runs`,
      );
      if (open?.events !== 0 || open.runs !== 0) {
        throw new Error(`${String(open?.events)} events and ${String(open?.runs)} runs are open`);
      }
    },
    { timeout: 20_000, interval: 50 },
  );

/** Waits until the worker has read the file text of document `id`'s current version. */
const textRead = (id: string) =>
  vi.waitFor(
    async () => {
      const { state } = await person.documents.getText({ path: { id } });
      if (state === 'not_read_yet') throw new Error(`The text of ${id} is not read yet`);
    },
    { timeout: 20_000, interval: 50 },
  );

/** The session cookie of someone with each role in Acme Docs, signed in the first time asked. */
const cookies = new Map<PersonRole, Promise<string>>();
const cookieOf = (role: PersonRole) => {
  if (role === 'owner') return Promise.resolve(stack.cookie);
  const found = cookies.get(role);
  if (found) return found;
  const signedIn = addPerson(stack.databaseUrl, stack.owner.organizationId, role, {
    name: `A ${role}`,
    email: `${role}@runtime-checks.example.com`,
  }).then((added) => signIn(stack.url, added));
  cookies.set(role, signedIn);
  return signedIn;
};

/** A job run as the api answers it (its PluginJobRunDetails), in the part the checks read. */
type RunAnswer = Omit<JobRunSeen, 'startedBy'> & { startedBy: { name: string } | null };

/** Sends a save of the plugin's settings as the Owner, as the Settings page does. */
const saveSettings = (settings: unknown) =>
  fetch(`${stack.url}/api/v1/plugins/${name}/settings`, {
    method: 'PATCH',
    headers: { cookie: stack.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ settings }),
  });

/** Sends an admin's plugin step, failing on any answer but 200. */
const step = async (path: string, body?: unknown) => {
  const answer = await stepsOn(() => stack).post(`${name}/${path}`, body);
  if (answer.status !== 200) {
    throw new Error(`${path} answered ${String(answer.status)}: ${JSON.stringify(answer.body)}`);
  }
};

runRuntimeChecks({
  name: 'real api',
  start: () =>
    Promise.resolve({
      person,
      otherPlugin,
      settle,
      textRead,
      log: () => Promise.resolve(workerLog.from(`plugin:${name}`).map(({ message }) => message)),
      disable: () => step('disable'),
      enable: () => step('enable', { approvedScopes: scopes }),
      saveSettings: async (settings) => {
        const saved = await saveSettings(settings);
        if (saved.status !== 200) {
          throw new Error(
            `Saving settings answered ${String(saved.status)}: ${await saved.text()}`,
          );
        }
      },
      refusalsOf: async (settings) => {
        const saved = await saveSettings(settings);
        if (saved.status === 200) return [];
        const { errors } = (await saved.json()) as { errors?: { message: string }[] };
        if (!errors) throw new Error(`Saving settings answered ${String(saved.status)}`);
        return errors.map(({ message }) => message);
      },
      pressCommand: async (key, role) => {
        const { status, body } = await callPlugin(
          stack.url,
          await cookieOf(role),
          'POST',
          `${name}/commands/${key}/run`,
        );
        return status === 200
          ? { status, runId: String(body.id) }
          : { status, code: String(body.code) };
      },
      startListAction: async (key, documentIds, role) => {
        const response = await fetch(`${stack.url}/api/v1/plugin-list-actions/${name}/${key}`, {
          method: 'POST',
          headers: { cookie: await cookieOf(role), 'content-type': 'application/json' },
          body: JSON.stringify({ documentIds }),
        });
        const body = (await response.json()) as Record<string, unknown>;
        const { status } = response;
        if (status === 200) return { status, runId: String(body.id) };
        const code = String(body.code);
        return status === 400 ? { status, code, errors: body.errors } : { status, code };
      },
      jobRun: async (runId): Promise<JobRunSeen> => {
        const { status, body } = await callPlugin(
          stack.url,
          stack.cookie,
          'GET',
          `${name}/runs/${runId}`,
        );
        if (status !== 200) throw new Error(`Run ${runId} answered ${String(status)}`);
        const run = body as unknown as RunAnswer;
        return {
          state: run.state,
          startedHow: run.startedHow,
          startedBy: run.startedBy?.name ?? null,
          itemCount: run.itemCount,
          doneCount: run.doneCount,
          failedCount: run.failedCount,
          failedItems: run.failedItems,
        };
      },
      failedEvents: async () => {
        const rows = await stack.sql(
          `select e.name, e.subject_id, jsonb_array_length(m.tries) as tries, m.last_error
             from event_done_marks m join events e on e.id = m.event_id
            where m.handler = $1 and m.state = 'failed'`,
          [`plugin:${name}`],
        );
        return rows.map((row) => ({
          name: String(row.name),
          subjectId: String(row.subject_id),
          tries: Number(row.tries),
          error: String(row.last_error),
        }));
      },
    }),
});
