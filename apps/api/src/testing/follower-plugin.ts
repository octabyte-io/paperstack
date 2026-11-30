import { expect } from 'vitest';
import { callApi } from './folder-access.js';
import { type TestPluginsFolder, testManifest } from './plugins-folder.js';

// The test-only plugin "Follower" (never in the repo's plugins folder), for the log tests: on each
// uploaded document it logs a line quoting its secret setting and starts its job `follow`, whose
// one item reads the document back through `ctx.api` and logs that it did.

const followerCode = `export default {
  events: {
    'document.created': async (event, ctx) => {
      ctx.log.info('Saw a new document, holding ' + ctx.settings.apiKey);
      await ctx.jobs.start('follow', { documentId: event.subject.id });
    },
  },
  jobs: {
    follow: {
      run: async (item, input, ctx) => {
        const id = input.documentId;
        await ctx.api.request('GET /api/v1/documents/{id}', { path: { id } });
        ctx.log.info('Followed the document');
      },
    },
  },
};
`;

/** Adds Follower to `folder`: it asks to read documents, hears `document.created` and has a secret `apiKey`. */
export async function addFollower(folder: TestPluginsFolder): Promise<void> {
  await folder.add('follower', {
    manifest: testManifest('follower', {
      scopes: ['documents:read'],
      events: ['document.created'],
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key' }],
      jobs: [{ key: 'follow', label: 'Follow' }],
    }),
    code: followerCode,
  });
}

/** Installs Follower on the api at `url` as `cookie`'s Owner, saves `apiKey` as its secret and turns it on. */
export async function turnOnFollower(url: string, cookie: string, apiKey: string): Promise<void> {
  const plugin = '/api/v1/plugins/follower';
  const call = (method: string, path: string, body?: unknown) =>
    callApi(url, cookie, method, `${plugin}${path}`, body);
  expect((await call('POST', '/install')).status).toBe(200);
  expect((await call('PATCH', '/settings', { settings: { apiKey } })).status).toBe(200);
  const enabled = await call('POST', '/enable', { approvedScopes: ['documents:read'] });
  expect(enabled.status).toBe(200);
}
