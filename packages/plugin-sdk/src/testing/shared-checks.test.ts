// The shared checks against the test environment: the same checks the api's tests run against a
// real api, so the in-memory PaperStack can't quietly drift from the real one (ADR 0098). Each
// check gets a fresh world, with the Owner and a plugin calling it through the real api-client.
import { PaperStack } from '@octabyte-io/paperstack-api-client';
import { runSharedChecks } from '@paperstack/shared-checks';

import type { Scope } from '../manifest/scopes.js';
import { fetchFor } from './in-memory/server.js';
import { type Person, World } from './in-memory/world.js';
import { address } from './plugin-under-test.js';

/** A 1×1 PNG, standing for the logo an Owner uploads in PaperStack's own settings screen. */
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

runSharedChecks({
  name: 'test environment',
  organization: ({ pluginScopes }) => {
    const world = new World();
    const signedIn = (person: Person) =>
      new PaperStack({
        url: address,
        token: 'person-token',
        fetch: fetchFor(world, { kind: 'person', ...person }),
      });
    const plugin = fetchFor(world, {
      kind: 'plugin',
      name: 'checks',
      user: { id: crypto.randomUUID(), name: 'Checks', deactivated: false },
      scopes: pluginScopes as readonly Scope[],
    });
    return Promise.resolve({
      person: signedIn(world.addPerson('Omar Ali', 'owner')),
      plugin: new PaperStack({ url: address, token: 'plugin-token', fetch: plugin }),
      addPerson: ({ name, role }) => Promise.resolve(signedIn(world.addPerson(name, role))),
      makeThumbnail: () => Promise.resolve(),
      makeLogo: () => {
        world.logo = { id: crypto.randomUUID(), bytes: png };
        return Promise.resolve();
      },
    });
  },
});
