import { expect } from 'vitest';
import { realPdf } from '@paperstack/config/test-files';
import { SetupCode } from '../setup/setup-code.js';
import { accessWalk, documentAccessWalk, trimmingDocumentMove } from './access-walk-calls.js';
import { emptyDatabaseSql } from './audit.js';
import { addDocuments } from './documents.js';
import { addReadyExport, addWaitingExport } from './exports.js';
import { keepNotes } from './data-plugins.js';
import { fieldDeleteWithOptions } from './field-walk-calls.js';
import { valueCalls } from './fields.js';
import { folderWalk } from './folder-walk-calls.js';
import { systemWalk } from './system-walk-calls.js';
import { logoClient } from './logos.js';
import { addPluginToken } from './plugin-tokens.js';
import { filePart, type Part, type startUploadHarness } from './upload-harness.js';
import {
  accountWalk,
  type Call,
  invited,
  logoPart,
  namedAsAtFirst,
  newEmail,
  type Params,
  teammate,
} from './walk-calls.js';

// The recording walk's calls (audit/recording-walk.test.ts), shared with its plugin half
// (audit/plugin-recording-walk.test.ts).

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Puts a tag straight into the database and answers its id. */
async function addTag(harness: Harness, name = 'Invoice'): Promise<string> {
  const [tag] = await harness.sql(
    `insert into tags (organization_id, name, color, created_by) values ($1, $3, 'blue', $2)
     returning id::text`,
    [harness.owner.organizationId, harness.owner.userId, name],
  );
  return String(tag?.id);
}

const tagged = async (harness: Harness) => ({ id: await addTag(harness) });

/** A document at the top and an empty folder Clients, to export; answers the folder's id. */
async function clientsFolder(harness: Harness): Promise<Params> {
  await upload(harness);
  const [folder] = await harness.sql(
    `insert into folders (organization_id, name, created_by) values ($1, 'Clients', $2)
     returning id::text`,
    [harness.owner.organizationId, harness.owner.userId],
  );
  return { folderId: String(folder?.id) };
}

/** Uploads a real PDF as a new document and answers its id. */
async function upload(harness: Harness): Promise<string> {
  const answer = await harness.upload([filePart('Invoice March.pdf', realPdf(1024))]);
  return String(answer.body.id);
}

/** A document and a tag; with `on`, the tag is on the document already. */
const documentAndTag =
  ({ on }: { on: boolean }) =>
  async (harness: Harness): Promise<Params> => {
    const id = await upload(harness);
    const tagId = await addTag(harness);
    if (on) {
      await harness.sql('insert into document_tags (document_id, tag_id) values ($1, $2)', [
        id,
        tagId,
      ]);
    }
    return { id, tagId };
  };

/** A document and a text field, the field filled in with `value` unless that is left out. */
const documentAndField =
  (value?: string) =>
  async (harness: Harness): Promise<Params> => {
    const calls = valueCalls(harness);
    const id = await upload(harness);
    const fieldId = await calls.addField('Supplier', 'text');
    if (value !== undefined) await calls.set(id, fieldId, value);
    return { id, fieldId };
  };

/** A document and a multi-select field with two options, `ticked` of them chosen already. */
const documentAndOptions =
  (ticked: number) =>
  async (harness: Harness): Promise<Params> => {
    const calls = valueCalls(harness);
    const id = await upload(harness);
    const fieldId = await calls.addField('Status', 'multi_select');
    const optionId = await calls.addOption(fieldId, 'Paid');
    const otherId = await calls.addOption(fieldId, 'Filed');
    for (const chosen of [optionId, otherId].slice(0, ticked)) {
      await calls.tick('PUT', id, fieldId, chosen);
    }
    return { id, fieldId, optionId };
  };

/** A text field. */
const aField = async (harness: Harness) => ({
  id: await valueCalls(harness).addField('Supplier', 'text'),
});

/** A select field, with an option when `withOption`. */
const selectField =
  ({ withOption }: { withOption: boolean }) =>
  async (harness: Harness): Promise<Params> => {
    const calls = valueCalls(harness);
    const id = await calls.addField('Status', 'select');
    return withOption ? { id, optionId: await calls.addOption(id, 'Paid') } : { id };
  };

/** A document with two versions. */
async function twoVersions(harness: Harness): Promise<Params> {
  const id = await upload(harness);
  await harness.addVersion(id, [filePart('Invoice March v2.pdf', realPdf(2048))]);
  return { id, number: '1' };
}

const uploaded = async (harness: Harness) => ({ id: await upload(harness), number: '1' });

/**
 * A document, and a token of the plugin `robot` (holding every scope, as the plugin half of the
 * walk makes it) to call with, for a call only plugin tokens may make.
 */
const uploadedForRobot = async (harness: Harness) => ({
  ...(await uploaded(harness)),
  pluginToken: await addPluginToken(harness, { name: 'robot', version: '1.2.0' }),
});

/** A document moved to the trash. */
async function trashed(harness: Harness): Promise<Params> {
  const id = await upload(harness);
  await harness.sql('update documents set deleted_at = now(), deleted_by = $2 where id = $1', [
    id,
    harness.owner.userId,
  ]);
  return { id };
}

/** Two documents and two tags, the second tag on the first document. */
async function twoDocumentsAndTags(harness: Harness): Promise<Params> {
  const { id = '', tagId = '' } = await documentAndTag({ on: true })(harness);
  return {
    first: id,
    second: await upload(harness),
    add: await addTag(harness, 'Receipt'),
    on: tagId,
  };
}

/** Hello, installed straight into the database, on when `enabled`; answers the path's `:name`. */
async function installedHello(harness: Harness, enabled: boolean): Promise<Params> {
  await harness.sql(
    `insert into installed_plugins (organization_id, name, version, installed_by, enabled)
     values ($1, 'hello', '1.0.0', $2, $3)`,
    [harness.owner.organizationId, harness.owner.userId, enabled],
  );
  return { name: 'hello' };
}

/** The settings check plugin, installed straight into the database; answers the path's `:name`. */
async function installedSettingsCheck(harness: Harness): Promise<Params> {
  await harness.sql(
    `insert into installed_plugins (organization_id, name, version, installed_by)
     values ($1, 'settings-check', '1.0.0', $2)`,
    [harness.owner.organizationId, harness.owner.userId],
  );
  return { name: 'settings-check' };
}

/** Chores (see `addChores`), installed on straight into the database; answers its `tidy-up` command. */
async function installedChores(harness: Harness): Promise<Params> {
  await harness.sql(
    `insert into installed_plugins (organization_id, name, version, installed_by, enabled)
     values ($1, 'chores', '1.0.0', $2, true)`,
    [harness.owner.organizationId, harness.owner.userId],
  );
  return { name: 'chores', command: 'tidy-up' };
}

/** Greeter installed and on, with a document to run its `stamp` call on. */
async function installedGreeter(harness: Harness): Promise<Params> {
  await harness.sql(
    `insert into installed_plugins (organization_id, name, version, installed_by, enabled)
     values ($1, 'greeter', '1.0.0', $2, true)`,
    [harness.owner.organizationId, harness.owner.userId],
  );
  const [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
  return { plugin: 'greeter', call: 'stamp', documentId };
}

/** The extension points check installed and on, with two documents to start a list action on. */
async function installedListAction(harness: Harness): Promise<Params> {
  await harness.sql(
    `insert into installed_plugins (organization_id, name, version, installed_by, enabled)
     values ($1, 'extension-points-check', '1.0.0', $2, true)`,
    [harness.owner.organizationId, harness.owner.userId],
  );
  const [one = '', two = ''] = await addDocuments(harness.databaseUrl, harness.owner, 2);
  return { plugin: 'extension-points-check', action: 'mark-many', one, two };
}

/** Chores installed and on, with a run of its `tidy` job waiting. */
async function choresRunWaiting(harness: Harness): Promise<Params> {
  const params = await installedChores(harness);
  const [run] = await harness.sql(
    `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
     select organization_id, id, name, 'tidy', 'null'::jsonb, 'event' from installed_plugins
     where organization_id = $1 and name = 'chores'
     returning id::text`,
    [harness.owner.organizationId],
  );
  return { ...params, run: String(run?.id) };
}

/** Chores installed and on, with a run of its `tidy` job finished with its one item failed. */
async function choresRunFailed(harness: Harness): Promise<Params> {
  const params = await installedChores(harness);
  const [run] = await harness.sql(
    `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how,
                                  state, item_count, failed_count, ended_at)
     select organization_id, id, name, 'tidy', 'null'::jsonb, 'event', 'finished_with_failures', 1, 1, now()
     from installed_plugins where organization_id = $1 and name = 'chores'
     returning id::text`,
    [harness.owner.organizationId],
  );
  await harness.sql(
    `insert into plugin_job_items (run_id, item, position, state, error)
     values ($1, 'tidy', 0, 'failed', 'Too messy.')`,
    [run?.id],
  );
  return { ...params, run: String(run?.id) };
}

/**
 * Every labelled endpoint, written by hand: how to call it (several ways when one call can't write
 * every activity its label names). Its label says what it should record (perhaps nothing); the
 * walk checks that exactly that is written. Each area adds its endpoints here as they get their
 * labels (the account endpoints' calls are kept in `testing/walk-calls.ts`).
 */
export const walk: Record<string, Call | Call[]> = {
  'POST /api/v1/tags': { body: { name: 'Receipt', color: 'green' }, badBody: { name: '' } },
  'PATCH /api/v1/tags/:id': {
    prepare: tagged,
    body: { name: 'Receipt', color: 'green' },
    badBody: { color: 'black' },
  },
  'DELETE /api/v1/tags/:id': { prepare: tagged },
  'POST /api/v1/fields': { body: { name: 'Amount', type: 'number' }, badBody: { name: '' } },
  'PATCH /api/v1/fields/:id': { prepare: aField, body: { name: 'Vendor' }, badBody: { name: '' } },
  'DELETE /api/v1/fields/:id': [{ prepare: aField }, fieldDeleteWithOptions],
  'POST /api/v1/fields/:id/options': {
    prepare: selectField({ withOption: false }),
    body: { name: 'Paid' },
    badBody: { name: '' },
  },
  'PATCH /api/v1/fields/:id/options/:optionId': {
    prepare: selectField({ withOption: true }),
    body: { name: 'Filed' },
    badBody: { name: '' },
  },
  'DELETE /api/v1/fields/:id/options/:optionId': { prepare: selectField({ withOption: true }) },
  'POST /api/v1/documents': { parts: [filePart('Invoice March.pdf', realPdf(1024))], badBody: {} },
  'PATCH /api/v1/documents/:id': [
    {
      prepare: async (harness) => {
        const [folder] = await harness.sql(
          `insert into folders (organization_id, name, created_by) values ($1, 'Old', $2)
           returning id::text`,
          [harness.owner.organizationId, harness.owner.userId],
        );
        return { id: await upload(harness), folderId: String(folder?.id) };
      },
      bodyOf: ({ folderId }) => ({ title: 'Invoice April', folderId }),
      badBody: { title: '' },
    },
    trimmingDocumentMove,
  ],
  'PUT /api/v1/documents/:id/tags/:tagId': { prepare: documentAndTag({ on: false }) },
  'DELETE /api/v1/documents/:id/tags/:tagId': { prepare: documentAndTag({ on: true }) },
  'PUT /api/v1/documents/:id/fields/:fieldId': [
    { prepare: documentAndField(), body: { value: 'Acme' }, badBody: {} },
    { prepare: documentAndField('Acme'), body: { value: '' }, badBody: {} },
  ],
  'DELETE /api/v1/documents/:id/fields/:fieldId': { prepare: documentAndField('Acme') },
  'PUT /api/v1/documents/:id/fields/:fieldId/options/:optionId': { prepare: documentAndOptions(0) },
  'DELETE /api/v1/documents/:id/fields/:fieldId/options/:optionId': [
    { prepare: documentAndOptions(2) },
    { prepare: documentAndOptions(1) },
  ],
  'POST /api/v1/documents/tags': {
    prepare: twoDocumentsAndTags,
    bodyOf: ({ first, second, add, on }) => ({
      documentIds: [first, second],
      add: [add],
      remove: [on],
    }),
    badBody: { documentIds: [] },
  },
  'DELETE /api/v1/documents/:id': { prepare: uploaded },
  'POST /api/v1/trash/:id/restore': { prepare: trashed },
  'DELETE /api/v1/trash/:id': { prepare: trashed },
  'DELETE /api/v1/trash': { prepare: trashed },
  'GET /api/v1/documents/:id/download': { prepare: uploaded, viewerMay: true },
  // Any role may export what it may download.
  'POST /api/v1/exports': {
    prepare: clientsFolder,
    bodyOf: ({ folderId }) => ({ scope: 'folder', folderId, versions: 'all' }),
    badBody: { scope: 'folder' },
    viewerMay: true,
  },
  'POST /api/v1/exports/preview': {
    prepare: clientsFolder,
    bodyOf: ({ folderId }) => ({ scope: 'folder', folderId }),
    badBody: { scope: 'folder' },
    viewerMay: true,
  },
  // Someone else's export, a Viewer's call too, answers 404, as an unknown id does.
  'GET /api/v1/exports/:id/download': {
    prepare: async (harness) => ({ id: await addReadyExport(harness) }),
    viewerMay: true,
  },
  'POST /api/v1/exports/:id/cancel': {
    prepare: async (harness) => ({ id: await addWaitingExport(harness) }),
    viewerMay: true,
  },
  'DELETE /api/v1/exports/:id': {
    prepare: async (harness) => ({ id: await addReadyExport(harness) }),
    viewerMay: true,
  },
  'GET /api/v1/documents/:id/preview': { prepare: uploaded, viewerMay: true },
  'GET /api/v1/documents/:id/text': { prepare: uploaded, viewerMay: true },
  'POST /api/v1/documents/:id/versions': {
    prepare: uploaded,
    parts: [filePart('Invoice March v2.pdf', realPdf(2048))],
    badBody: {},
  },
  'POST /api/v1/documents/:id/versions/:number/restore': { prepare: twoVersions },
  'GET /api/v1/documents/:id/versions/:number/download': { prepare: uploaded, viewerMay: true },
  'GET /api/v1/documents/:id/versions/:number/preview': { prepare: uploaded, viewerMay: true },
  'GET /api/v1/documents/:id/versions/:number/text': { prepare: uploaded, viewerMay: true },
  'PUT /api/v1/documents/:id/versions/:number/plugin-text': {
    prepare: uploadedForRobot,
    asPlugin: true,
    body: { text: 'Starbucks Total 4.50' },
    badBody: { text: 42 },
  },
  'POST /api/v1/invites': { bodyOf: () => ({ email: newEmail() }), badBody: { email: 'nope' } },
  'POST /api/v1/invites/:id/resend': { prepare: invited },
  'POST /api/v1/invites/:id/link': { prepare: invited },
  'DELETE /api/v1/invites/:id': { prepare: invited },
  'POST /api/v1/invites/lookup': {
    prepare: invited,
    bodyOf: ({ token }) => ({ token }),
    badBody: {},
    signedOut: true,
  },
  'POST /api/v1/invites/accept': {
    prepare: invited,
    bodyOf: ({ token }) => ({ token, name: 'Bo Park', password: 'paper boats float well' }),
    badBody: {},
    signedOut: true,
  },
  'PATCH /api/v1/memberships/:id': {
    prepare: teammate({ deactivated: false }),
    body: { role: 'admin' },
    badBody: { role: 'boss' },
  },
  'POST /api/v1/memberships/:id/deactivate': { prepare: teammate({ deactivated: false }) },
  'POST /api/v1/memberships/:id/reactivate': { prepare: teammate({ deactivated: true }) },
  'PATCH /api/v1/organization': [
    {
      prepare: namedAsAtFirst,
      body: { name: 'Acme Records', slug: 'acme-records' },
      badBody: { slug: 'A' },
    },
    {
      prepare: namedAsAtFirst,
      body: { defaultLevel: 'view' },
      badBody: { defaultLevel: 'manage' },
    },
  ],
  'PUT /api/v1/organization/logo': { prepare: namedAsAtFirst, parts: [logoPart], badBody: {} },
  'DELETE /api/v1/organization/logo': {
    prepare: async (harness) => {
      await namedAsAtFirst(harness);
      await logoClient(harness).put([logoPart]);
      return {};
    },
  },
  'POST /api/v1/setup': {
    prepare: async (harness) => {
      await harness.sql(emptyDatabaseSql);
      return { setupCode: harness.api.get(SetupCode).make() };
    },
    bodyOf: ({ setupCode }) => ({
      organizationName: 'Acme Docs',
      ownerName: 'Ann Lee',
      email: 'ann@example.com',
      password: 'correct horse battery staple',
      setupCode,
    }),
    badBody: {},
    signedOut: true,
    notSetUp: true,
  },
  'POST /api/v1/setup/from-server': {
    prepare: async (harness) => {
      await harness.sql(emptyDatabaseSql);
      return {};
    },
    body: {
      organizationName: 'Acme Docs',
      ownerName: 'Ann Lee',
      email: 'ann@example.com',
      password: 'correct horse battery staple',
    },
    badBody: {},
    signedOut: true,
    notSetUp: true,
    throughDoor: true,
  },
  ...accountWalk,
  ...folderWalk,
  ...systemWalk,
  ...accessWalk,
  ...documentAccessWalk,
  'POST /api/v1/plugins/:name/install': { prepare: () => Promise.resolve({ name: 'hello' }) },
  'POST /api/v1/plugins/:name/enable': {
    prepare: (harness) => installedHello(harness, false),
    body: { approvedScopes: ['documents:read'] },
    badBody: { approvedScopes: ['not-a-scope'] },
  },
  'POST /api/v1/plugins/:name/approve-scopes': {
    prepare: (harness) => installedHello(harness, true),
    body: { approvedScopes: ['documents:read'] },
    badBody: { approvedScopes: ['not-a-scope'] },
  },
  // No plugin needs Hello, so the flag holds nothing off (the needed turn-off tests cover that).
  'POST /api/v1/plugins/:name/disable': {
    prepare: (harness) => installedHello(harness, true),
    body: { holdOffDependents: true },
    badBody: { holdOffDependents: 'yes' },
  },
  // Hello keeps no data, so its entry says so (the uninstall tests cover kept and deleted data).
  'DELETE /api/v1/plugins/:name': {
    prepare: (harness) => installedHello(harness, false),
    saved: async (harness) => {
      expect(await harness.sql('select details from audit_entries')).toEqual([
        { details: { version: '1.0.0', data: 'none' } },
      ]);
    },
  },
  // Walk-keeper keeps one note, its folder gone (the kept data tests cover the rest).
  'DELETE /api/v1/plugins/:name/data': {
    prepare: async (harness) => {
      await keepNotes(harness.databaseUrl, 'walk-keeper', harness.owner.organizationId);
      return { name: 'walk-keeper' };
    },
    saved: async (harness) => {
      expect(await harness.sql('select details from audit_entries')).toEqual([
        { details: { records: 1 } },
      ]);
    },
  },
  'PATCH /api/v1/plugins/:name/settings': [
    {
      prepare: installedSettingsCheck,
      body: { settings: { greeting: 'Hi', pages: 30 } },
      badBody: { settings: { pages: 5 } },
      saved: async (harness) => {
        const entries = await harness.sql('select details from audit_entries');
        expect(entries).toEqual([
          {
            details: {
              greeting: { label: 'Greeting', from: null, to: 'Hi' },
              pages: { label: 'Pages', from: null, to: 30 },
            },
          },
        ]);
      },
    },
    // Clearing what is at its default already changes nothing, so writes nothing.
    { prepare: installedSettingsCheck, body: { settings: { greeting: null } } },
  ],
  'POST /api/v1/plugins/:name/commands/:command/run': { prepare: installedChores },
  'POST /api/v1/plugin-calls/:plugin/:call': [
    {
      prepare: installedGreeter,
      bodyOf: ({ documentId }) => ({ documentId, input: { loud: true } }),
      badBody: { documentId: 5 },
    },
    // A settings call runs on no document: its entry is about the plugin.
    {
      prepare: async (harness) => ({ ...(await installedGreeter(harness)), call: 'reset' }),
      body: {},
      badBody: { input: 'x'.repeat(65 * 1024) },
      saved: async (harness) => {
        expect(
          await harness.sql('select subject_kind, subject_id, subject_name from audit_entries'),
        ).toEqual([{ subject_kind: 'plugin', subject_id: 'greeter', subject_name: 'Greeter' }]);
      },
    },
  ],
  'POST /api/v1/plugin-list-actions/:plugin/:action': {
    prepare: installedListAction,
    bodyOf: ({ one, two }) => ({ documentIds: [one, two] }),
    badBody: { documentIds: [] },
    saved: async (harness) => {
      expect(
        await harness.sql('select subject_kind, subject_id, details from audit_entries'),
      ).toEqual([
        {
          subject_kind: 'plugin',
          subject_id: 'extension-points-check',
          details: {
            plugin: 'extension-points-check',
            pluginName: 'Extension points check',
            action: 'mark-many',
            label: 'Mark',
            job: 'mark-all',
            run: expect.any(String) as unknown,
            documents: 2,
          },
        },
      ]);
    },
  },
  'POST /api/v1/plugins/:name/runs/:run/stop': { prepare: choresRunWaiting },
  'GET /api/v1/plugins/:name/runs/:run/failed-items/download': { prepare: choresRunFailed },
  'POST /api/v1/plugins/:name/runs/:run/retry': {
    prepare: choresRunFailed,
    saved: async (harness) => {
      expect(await harness.sql('select details from audit_entries')).toEqual([
        { details: { job: 'tidy', label: 'Tidy', run: expect.any(String) as unknown, items: 1 } },
      ]);
    },
  },
};

/** What one call sends: JSON or a multipart form. */
export interface Sent {
  json?: object;
  parts?: Part[];
}

/** What `walked` sends to succeed. */
export const goodBody = (walked: Call, params: Params): Sent =>
  walked.parts ? { parts: walked.parts } : { json: walked.bodyOf?.(params) ?? walked.body };

/** Every way the walk calls each endpoint. */
export const calls = Object.entries(walk).map(
  ([route, walked]) => [route, [walked].flat()] as const,
);
