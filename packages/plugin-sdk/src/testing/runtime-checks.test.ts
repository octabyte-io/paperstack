// The runtime checks against the test environment: the tiny runtime plugin's very code, run here
// as the api's tests run it on the real plugin stack, so the test environment's copy of which
// events a plugin hears, how often it is tried, its hooks, its settings, its commands and its job
// runs can't drift from the real runtime (ADR 0098).
import { PaperStack, type PaperStackError } from '@octabyte-io/paperstack-api-client';
import { type PersonRole, runRuntimeChecks, runtimePlugin } from '@paperstack/shared-checks';

import { createTestEnvironment, type TestEnvironment } from './index.js';
import { fetchFor } from './in-memory/server.js';
import { pluginFromCode } from './plugin-from-code.js';
import { address } from './plugin-under-test.js';
import { worldOf } from './test-environment.js';

const plugin = pluginFromCode(runtimePlugin.code);

/** What starts the error of a refused save, before its messages joined by "; ". */
const refusedSave = 'The plugin’s settings can’t be saved: ';

/** The real api-client as another plugin in `ps`'s organization, approved for `documents:write`. */
function otherPluginOf(ps: TestEnvironment): PaperStack {
  const world = worldOf(ps);
  if (!world) throw new Error('Not a test environment');
  const caller = {
    kind: 'plugin',
    name: 'text-giver',
    user: { id: crypto.randomUUID(), name: 'Text giver', deactivated: false },
    scopes: ['documents:write'],
  } as const;
  return new PaperStack({
    url: address,
    token: 'other-plugin-token',
    fetch: fetchFor(world, caller),
  });
}

/** Someone with `role` in `ps`'s organization, added the first time they are asked for. */
function peopleOf(ps: TestEnvironment) {
  const people = new Map<PersonRole, Promise<PaperStack>>([['owner', Promise.resolve(ps.person)]]);
  return (role: PersonRole) => {
    const found = people.get(role);
    if (found) return found;
    const added = ps.addPerson({ name: `A ${role}`, role: role as Exclude<PersonRole, 'owner'> });
    people.set(role, added);
    return added;
  };
}

runRuntimeChecks({
  name: 'test environment',
  start: async () => {
    const ps = await createTestEnvironment({ plugin, manifest: runtimePlugin.manifest });
    const person = peopleOf(ps);
    return {
      person: ps.person,
      otherPlugin: otherPluginOf(ps),
      settle: () => ps.settle(),
      textRead: (documentId) => {
        ps.setText(documentId, 'The words of the file');
        return Promise.resolve();
      },
      log: () => Promise.resolve(ps.log.map(({ message }) => message)),
      failedEvents: () =>
        Promise.resolve(
          ps.failedEvents.map(({ event, tries, error }) => ({
            name: event.name,
            subjectId: event.subject.id,
            tries,
            error,
          })),
        ),
      disable: () => ps.plugin.disable(),
      enable: () => ps.plugin.enable(),
      saveSettings: (values) => ps.plugin.saveSettings(values),
      refusalsOf: async (values) => {
        try {
          await ps.plugin.saveSettings(values);
          return [];
        } catch (error) {
          const refused = (error as Error).message.replace(refusedSave, '');
          return refused.split('; ');
        }
      },
      pressCommand: async (key, role) => {
        try {
          const { id } = await ps.plugin.pressCommand(key, { by: await person(role) });
          return { status: 200, runId: id };
        } catch (error) {
          const { status, code } = error as { status: number; code: string };
          return { status, code };
        }
      },
      startListAction: async (key, documentIds, role) => {
        try {
          const { id } = await ps.plugin.startListAction(key, {
            documentIds,
            by: await person(role),
          });
          return { status: 200, runId: id };
        } catch (error) {
          const { status, code, problem } = error as PaperStackError;
          return status === 400 ? { status, code, errors: problem.errors } : { status, code };
        }
      },
      jobRun: (runId) => {
        const run = ps.jobRuns().find(({ id }) => id === runId);
        if (!run) return Promise.reject(new Error(`No job run ${runId}`));
        const { status, startedHow, startedBy, itemCount, doneCount, failedCount } = run;
        return Promise.resolve({
          state: status,
          startedHow,
          startedBy: startedBy?.name ?? null,
          itemCount,
          doneCount,
          failedCount,
          failedItems: run.failedItems,
        });
      },
      close: () => ps.close(),
    };
  },
});
