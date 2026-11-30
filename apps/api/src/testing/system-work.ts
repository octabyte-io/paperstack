import type { startUploadHarness } from './upload-harness.js';

// Background work of Settings → System put straight in the database: installed plugins, their job
// runs, and events with their handlers' delivery lines.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** GET /api/v1/system/queues with `headers`, as status and body. */
export async function listQueues(harness: Harness, headers: Record<string, string>) {
  const response = await fetch(`${harness.url}/api/v1/system/queues`, { headers });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Installs plugin `name` straight in the database, on or off, and answers its row's id. */
export async function installPlugin(
  harness: Harness,
  name: string,
  enabled: boolean,
): Promise<string> {
  const [row] = await harness.sql(
    `insert into installed_plugins (organization_id, name, version, enabled, installed_by)
     values ($1, $2, '1.0.0', $3, $4) returning id::text`,
    [harness.owner.organizationId, name, enabled, harness.owner.userId],
  );
  return String(row?.id);
}

/** Adds one job run of plugin `name` (installed as `installedId`) in `state`. */
export async function addJobRun(
  harness: Harness,
  installedId: string,
  name: string,
  state: string,
): Promise<void> {
  await harness.sql(
    `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how, state)
     values ($1, $2, $3, 'sweep', 'null', 'event', $4)`,
    [harness.owner.organizationId, installedId, name, state],
  );
}

/** Adds one event of the organization, with one delivery line per handler in the state given. */
export async function addEventLines(
  harness: Harness,
  lines: Record<string, string>,
): Promise<void> {
  const [event] = await harness.sql(
    `insert into events (name, version, happened_at, organization_id, doer_kind, subject_kind, subject_id, data)
     values ('document.created', 1, now(), $1, 'system', 'document', gen_random_uuid()::text, '{}')
     returning id::text, subject_id`,
    [harness.owner.organizationId],
  );
  for (const [handler, state] of Object.entries(lines)) {
    await harness.sql(
      'insert into event_done_marks (event_id, handler, subject_id, state) values ($1, $2, $3, $4)',
      [event?.id, handler, event?.subject_id, state],
    );
  }
}
