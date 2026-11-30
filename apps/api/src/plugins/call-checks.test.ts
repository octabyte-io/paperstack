// The plugin call checks against the real plugin stack: the tiny call plugin the plugin SDK's tests
// run in the test environment, here in its own process under the real worker, its calls run
// through the real endpoint by people signed in on the web, so the test environment's copy of a
// call's refusals and failures can't drift from this one (ADR 0098). Every check shares one
// organization (Acme Docs) with the plugin on; each person a check adds is a new membership there.
import { PaperStack, PaperStackError, type Problem } from '@octabyte-io/paperstack-api-client';
import { callPlugin, runCallChecks } from '@paperstack/shared-checks';
import { afterAll, beforeAll } from 'vitest';
import { addAccessToken } from '../testing/access-tokens.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { addPerson, signInAs } from '../testing/users.js';

const { name, scopes } = callPlugin.manifest;
const folder = TestPluginsFolder.make();
let stack: PluginStack;
let owner: PaperStack;
/** The web session cookie of each signed-in client. */
const cookies = new Map<PaperStack, string>();
let people = 0;

beforeAll(async () => {
  await folder.add(name, { manifest: callPlugin.manifest, code: callPlugin.code });
  stack = await startPluginStack({ folder });
  await stepsOn(() => stack).turnOn(name, scopes);
  const { token } = await addAccessToken(stack.databaseUrl, stack.owner.membershipId);
  owner = new PaperStack({ url: stack.url, token });
  cookies.set(owner, stack.cookie);
});

afterAll(async () => {
  await stack.stop();
});

/** What a call answered, with its fact lines. */
interface Answered {
  readonly answer: unknown;
  readonly facts?: Readonly<Record<string, unknown>>;
}

/** Runs call `key` with `body` as `cookie`; answers its whole answer, or throws its problem. */
async function call(key: string, body: unknown, cookie: string): Promise<Answered> {
  const response = await fetch(`${stack.url}/api/v1/plugin-calls/${name}/${key}`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = (await response.json()) as Answered & Problem;
  if (response.status !== 200) throw new PaperStackError(answer, response.headers);
  return answer;
}

/** The session cookie of `as`, one of the clients this stack signed in. */
const cookieOf = (as: PaperStack) => {
  const cookie = cookies.get(as);
  if (cookie === undefined) throw new Error('No one this stack signed in');
  return cookie;
};

runCallChecks({
  name: 'real api',
  organization: () =>
    Promise.resolve({
      person: owner,
      addPerson: async ({ name: personName, role }) => {
        people += 1;
        const added = await addPerson(stack.databaseUrl, stack.owner.organizationId, role, {
          name: personName,
          email: `caller-${String(people)}@example.com`,
        });
        const { token } = await addAccessToken(stack.databaseUrl, added.membershipId);
        const client = new PaperStack({ url: stack.url, token });
        cookies.set(client, await signInAs(stack.url, added.email, added.password));
        return client;
      },
      call: async (key, body, as) => (await call(key, body, cookieOf(as))).answer,
      callFacts: async (key, body, as) => (await call(key, body, cookieOf(as))).facts,
      turnOff: () => stepsOn(() => stack).turnOff(name),
      turnOn: () => stepsOn(() => stack).turnOn(name, scopes),
    }),
});
