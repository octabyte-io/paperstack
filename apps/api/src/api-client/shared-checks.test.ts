// The shared checks against the real api: the same checks the plugin SDK's tests run against its
// test environment, so that copy of PaperStack can't quietly drift from this one (ADR 0098). Every
// check shares one organization (Acme Docs), its Owner calling with an access token and each check's
// plugin with a plugin token of its own, approved for the scopes the check asks for; each person a
// check adds is a new membership there, calling with an access token of their own.
import { PaperStack } from '@octabyte-io/paperstack-api-client';
import { runSharedChecks } from '@paperstack/shared-checks';
import { afterAll, beforeAll } from 'vitest';
import type { Scope } from '../roles/scopes.js';
import { addAccessToken } from '../testing/access-tokens.js';
import { logoClient, solidPng } from '../testing/logos.js';
import { startClientHarness } from '../testing/api-client.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { putThumbnail } from '../testing/thumbnails.js';
import { addPerson } from '../testing/users.js';

let harness: Awaited<ReturnType<typeof startClientHarness>>;
let plugins = 0;
let people = 0;

beforeAll(async () => {
  harness = await startClientHarness();
});

afterAll(async () => {
  await harness.stop();
});

runSharedChecks({
  name: 'real api',
  organization: async ({ pluginScopes }) => {
    plugins += 1;
    const token = await addPluginToken(harness, {
      name: `checks-${String(plugins)}`,
      scopes: pluginScopes as readonly Scope[],
    });
    return {
      person: await harness.clientWith(),
      plugin: new PaperStack({ url: harness.url, token }),
      addPerson: async ({ name, role }) => {
        people += 1;
        const { membershipId } = await addPerson(
          harness.databaseUrl,
          harness.owner.organizationId,
          role,
          { name, email: `person-${String(people)}@example.com` },
        );
        const { token: personToken } = await addAccessToken(harness.databaseUrl, membershipId);
        return new PaperStack({ url: harness.url, token: personToken });
      },
      makeThumbnail: async (documentId, versionNumber) => {
        await putThumbnail(harness, documentId, versionNumber);
      },
      makeLogo: async () => {
        await logoClient(harness).upload(await solidPng(8, 8));
      },
    };
  },
});
