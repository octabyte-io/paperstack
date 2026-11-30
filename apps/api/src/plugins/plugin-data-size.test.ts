import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import { startApi } from '../start-api.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { addDataPlugin, notesTable } from '../testing/data-plugins.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  callPlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { addPerson, signIn } from '../testing/users.js';
import { INSTALL_KIND } from './plugin-data.js';

const taggedDocumentsTable = `CREATE TABLE "tagged_documents" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL, "tag_name" text NOT NULL);`;

// Tally keeps notes and tagged documents for Acme Docs (organization A) and Other Co
// (organization B), whose rows are added straight into its tables; Blank-slate has tables with
// nothing in them; No-tables ships no migrations at all.
describe('how much data a plugin keeps', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let organizationB: string;

  beforeAll(async () => {
    await addDataPlugin(folder, 'tally', {
      '0000_notes': [notesTable],
      '0001_tagged_documents': [
        taggedDocumentsTable,
        `CREATE VIEW "long_notes" AS SELECT * FROM "notes" WHERE length("body") > 1;`,
      ],
    });
    await addDataPlugin(folder, 'blank-slate', { '0000_notes': [notesTable] });
    await folder.add('no-tables', { manifest: testManifest('no-tables') });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    for (const name of ['tally', 'blank-slate', 'no-tables']) {
      expect((await postPlugin(stack.url, stack.cookie, `${name}/install`)).status).toBe(200);
    }
    ({ organizationId: organizationB } = await addOtherOrganization(stack.databaseUrl));
    await stack.sql(
      `insert into plugin_tally.notes (organization_id, body)
       values ($1, 'A1'), ($1, 'A2'), ($1, 'A3'), ($2, 'B1'), ($2, 'B2')`,
      [stack.owner.organizationId, organizationB],
    );
    await stack.sql(
      `insert into plugin_tally.tagged_documents (organization_id, tag_name)
       values ($1, 'PDF'), ($2, 'Image')`,
      [stack.owner.organizationId, organizationB],
    );
  });

  afterAll(async () => {
    await stack.stop();
  });

  const dataOf = (name: string, cookie = stack.cookie, url = stack.url) =>
    callPlugin(url, cookie, 'GET', `${name}/data`);

  it('counts only the signed-in organization’s records, per table with readable names', async () => {
    const answer = await dataOf('tally');

    expect(answer).toMatchObject({
      status: 200,
      body: {
        hasTables: true,
        records: 4,
        tables: [
          { name: 'notes', label: 'Notes', records: 3 },
          { name: 'tagged_documents', label: 'Tagged documents', records: 1 },
        ],
      },
    });
  });

  it('gives the size in MB on a self-hosted install, for all of it and each table', async () => {
    const { body } = await dataOf('tally');

    expect(body.sizeMb).toBeGreaterThan(0);
    for (const table of body.tables as { sizeMb: unknown }[]) {
      expect(table.sizeMb).toBeGreaterThan(0);
    }
  });

  it('tells a plugin with empty tables from one that keeps no data', async () => {
    expect(await dataOf('blank-slate')).toMatchObject({
      status: 200,
      body: { hasTables: true, records: 0, tables: [{ label: 'Notes', records: 0 }] },
    });
    expect(await dataOf('no-tables')).toEqual({
      status: 200,
      body: { hasTables: false, records: 0, sizeMb: null, tables: [] },
    });
  });

  it('gives no size on PaperStack Cloud, where the tables are shared with other organizations', async () => {
    const cloud: INestApplication = await startApi(
      testApiEnv(stack.databaseUrl, {
        PLUGINS_PATH: folder.path,
        STORAGE_LOCAL_PATH: stack.storageFolder,
      }),
      {
        createApp: swapProviders(
          { provide: QUEUE_PREFIX, useValue: stack.queuePrefix },
          { provide: INSTALL_KIND, useValue: 'cloud' },
        ),
      },
    );
    try {
      const { body } = await dataOf('tally', stack.cookie, await cloud.getUrl());

      expect(body).toMatchObject({ hasTables: true, records: 4, sizeMb: null });
      expect(body.tables).toEqual([
        { name: 'notes', label: 'Notes', records: 3, sizeMb: null },
        { name: 'tagged_documents', label: 'Tagged documents', records: 1, sizeMb: null },
      ]);
    } finally {
      await cloud.close();
    }
  });

  it('answers 404 for a plugin not installed in the organization', async () => {
    await stack.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by)
       values ($1, 'stray', '1.0.0', $2)`,
      [organizationB, stack.owner.userId],
    );

    for (const name of ['stray', 'unheard-of']) {
      expect(await dataOf(name)).toMatchObject({
        status: 404,
        body: { code: 'plugin_not_found' },
      });
    }
  });

  it('lets only the Owner and Admins in: Members, Viewers and access tokens are refused', async () => {
    const admin = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'admin', {
      email: 'tally-admin@example.com',
    });
    expect((await dataOf('tally', await signIn(stack.url, admin))).status).toBe(200);

    for (const role of ['member', 'viewer'] as const) {
      const person = await addPerson(stack.databaseUrl, stack.owner.organizationId, role, {
        email: `tally-${role}@example.com`,
      });
      expect(await dataOf('tally', await signIn(stack.url, person))).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
    }
    const { token } = await addAccessToken(stack.databaseUrl, stack.owner.membershipId);
    const answer = await fetch(`${stack.url}/api/v1/plugins/tally/data`, {
      headers: bearer(token),
    });
    expect(answer.status).toBe(403);
    expect(await answer.json()).toMatchObject({ code: 'not_for_access_tokens' });
  });
});
