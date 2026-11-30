// The plugin call checks against the test environment: the tiny call plugin's very code, its calls
// run here as `ps.plugin.call` runs them and on the api's real plugin stack, so the test
// environment's copy of a call's refusals and failures can't drift from the real api (ADR 0098).
// Each check gets a fresh world, with the plugin on.
import { PaperStack } from '@octabyte-io/paperstack-api-client';
import { callPlugin, runCallChecks } from '@paperstack/shared-checks';

import type { JsonValue } from '../index.js';
import { checkManifest } from '../manifest/check-manifest.js';
import { fetchFor } from './in-memory/server.js';
import { type Person, World } from './in-memory/world.js';
import { PluginCalls } from './plugin-call.js';
import { pluginFromCode } from './plugin-from-code.js';
import { address, PluginUnderTest } from './plugin-under-test.js';

const plugin = pluginFromCode(callPlugin.code);
const checked = checkManifest(callPlugin.manifest);
if (!checked.ok) throw new Error(checked.problems.join('; '));
const { manifest } = checked;

/** The call request `body` sends, as the screen sends it. */
const requestOf = (body: Readonly<Record<string, unknown>>) => {
  const { documentId, input } = body as { documentId?: string; input?: JsonValue };
  return { documentId, input };
};

runCallChecks({
  name: 'test environment',
  organization: () => {
    const world = new World();
    const underTest = new PluginUnderTest(plugin, manifest, world, {
      kind: 'plugin',
      name: manifest.name,
      user: { id: crypto.randomUUID(), name: manifest.displayName, deactivated: false },
      scopes: manifest.scopes,
    });
    underTest.switchOn();
    const calls = new PluginCalls(underTest);
    const people = new Map<PaperStack, Person>();
    const signedIn = (person: Person) => {
      const client = new PaperStack({
        url: address,
        token: 'person-token',
        fetch: fetchFor(world, { kind: 'person', ...person }),
      });
      people.set(client, person);
      return client;
    };
    const personOf = (as: PaperStack) => {
      const person = people.get(as);
      if (!person) throw new Error('No one this world signed in');
      return person;
    };
    return Promise.resolve({
      person: signedIn(world.addPerson('Omar Ali', 'owner')),
      addPerson: ({ name, role }) => Promise.resolve(signedIn(world.addPerson(name, role))),
      call: (key, body, as) => calls.run(personOf(as), key, requestOf(body)),
      callFacts: async (key, body, as) => {
        const { facts } = await calls.answered(personOf(as), key, requestOf(body));
        if (facts === undefined) return undefined;
        // The api answers only that a line failed; why is the test environment's own word.
        return Object.fromEntries(
          Object.entries(facts).map(([line, judged]) => [
            line,
            'failed' in judged ? { failed: true } : judged,
          ]),
        );
      },
      turnOff: () => underTest.disable(),
      turnOn: () => underTest.enable(),
    });
  },
});
