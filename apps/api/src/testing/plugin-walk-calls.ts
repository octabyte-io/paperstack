import { emptyAuditLog } from './audit.js';
import { startUploadHarness } from './upload-harness.js';
import { expectEventsOfEntries, type WalkSends } from './walk-events.js';

/**
 * The recording walk's step for what the api does by itself as it starts, since no endpoint takes
 * in a new plugin version. Starts an api on `pluginsPath` (holding Hello 1.0.0, asking for
 * `documents:read`) with Hello 0.9.0 installed, approved one scope more and with a setting saved
 * that it no longer has, restarts it, and answers what it wrote by itself, checking each entry
 * sent its event (noted in `seen`).
 */
export async function newPluginVersionTakenIn(
  pluginsPath: string,
  seen: WalkSends,
): Promise<string[]> {
  const started = await startUploadHarness({ env: { PLUGINS_PATH: pluginsPath } });
  try {
    await started.sql(
      `with installed as (
         insert into installed_plugins (organization_id, name, version, installed_by,
                                        approved_scopes, approved_by, approved_at)
         values ($1, 'hello', '0.9.0', $2, '{documents:read,tags:write}', $2, now())
         returning id)
       insert into plugin_settings (installed_plugin_id, key, value)
       select id, 'gone', 'true'::jsonb from installed`,
      [started.owner.organizationId, started.owner.userId],
    );
    await emptyAuditLog(started.databaseUrl);
    await started.restartApi();
    await expectEventsOfEntries(started.sql, seen);
    const written = await started.sql('select activity from audit_entries');
    return written.map(({ activity }) => String(activity));
  } finally {
    await started.stop();
  }
}
