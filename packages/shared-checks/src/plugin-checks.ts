// What a plugin's token is refused, checked through the real api-client as the plugin: a call
// outside its approved scopes, and a call only a person may make.
import { expect } from 'vitest';

import type { CheckGroup } from './check.js';
import { expectProblem, refusalOf } from './problems.js';

const scopes: CheckGroup = {
  name: 'a plugin’s scopes',
  checks: [
    {
      name: 'let a plugin make a call its approved scopes hold',
      pluginScopes: ['documents:read'],
      run: async ({ plugin }) => {
        const page = await plugin.tags.list({ query: { limit: 1 } });

        expect(page.items.length).toBeLessThanOrEqual(1);
      },
    },
    {
      name: 'refuse a call outside its approved scopes with 403 insufficient_scope, naming the scope',
      pluginScopes: ['team:read'],
      run: async ({ plugin }) => {
        const refused = await refusalOf(plugin.documents.list());

        expectProblem(refused, 403, 'insufficient_scope');
        expect(refused.headers.get('www-authenticate')).toBe(
          'Bearer realm="paperstack", error="insufficient_scope", scope="documents:read"',
        );
      },
    },
    {
      name: 'count a scope that holds the one a call needs, as documents:write holds documents:read',
      pluginScopes: ['documents:write'],
      run: async ({ plugin }) => {
        await expect(plugin.documents.list({ query: { limit: 1 } })).resolves.toBeDefined();
      },
    },
    {
      name: 'refuse a person-only call with 403 not_for_plugins, whatever its scopes',
      pluginScopes: ['documents:read', 'documents:write', 'team:read'],
      run: async ({ plugin }) => {
        expectProblem(await refusalOf(plugin.me.get()), 403, 'not_for_plugins');
      },
    },
  ],
};

export const pluginChecks: readonly CheckGroup[] = [scopes];
