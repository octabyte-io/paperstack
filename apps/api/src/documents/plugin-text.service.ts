import { Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { documentVersions, documentVersionTexts } from '../database/schema/index.js';
import { isPluginTextOf } from '../file-texts/file-text-row.js';
import { cutMessage, keepWords, wordsConfig } from '../file-texts/save-file-text.js';
import type { CallingPlugin, SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import { documentNotFound, isDocumentId } from './document-not-found.js';
import type { PluginTextSaved } from './file-text.schemas.js';
import { lockDocumentInUse } from './lock-document.js';
import { isVersionNumber, versionNotFound } from './version-not-found.js';

/** The words plugins hand in for versions of the documents they see (plugin text, ADR 0114). */
@Injectable()
export class PluginTextService {
  private readonly logger = new Logger('Plugin text');

  constructor(
    private readonly database: Database,
    private readonly sight: SightService,
    private readonly clock: Clock,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Keeps `text` as the calling plugin's text for version `number` of one of the organization's
   * documents in use (ADR 0116), replacing the plugin's own earlier text for that version and never
   * another's or the file text. It is kept as file text is: tidied as plain text, cut to fit, and
   * empty for a file with no words. A malformed, unknown, trashed or hidden document answers
   * `404 document_not_found`, then a malformed or unknown number `404 version_not_found`, and
   * nothing changes. A change records `version.text_saved` (sending the event of that name); the
   * same text again changes nothing, records nothing and keeps the text's saved time.
   */
  async set(signedIn: SignedInContext, id: string, number: string, text: string) {
    const { plugin } = signedIn;
    // `@PluginOnly()` lets only a plugin token through; this only tells the type checker so.
    if (!plugin) throw new Error('Plugin text came from something other than a plugin');
    if (!isDocumentId(id)) throw documentNotFound();
    return this.database.db.transaction(async (tx): Promise<PluginTextSaved> => {
      const sight = await this.sight.of(signedIn, tx);
      const { organizationId } = signedIn.membership;
      const document = await lockDocumentInUse(tx, sight, organizationId, id, 'edit');
      const [version] = isVersionNumber(number)
        ? await tx
            .select({ id: documentVersions.id, number: documentVersions.versionNumber })
            .from(documentVersions)
            .where(
              and(
                eq(documentVersions.documentId, id),
                eq(documentVersions.versionNumber, Number(number)),
              ),
            )
        : [];
      if (!version) throw versionNotFound();
      const now = this.clock.now();
      const { saved, words, tidyLength } = await keepWords(
        // Plugin text is tidied as plain text, whatever the file it was found in.
        { text, mimeType: 'text/plain' },
        ({ body, cut }) =>
          // A savepoint, so that words Postgres refuses as too many leave the transaction usable.
          tx.transaction((savepoint) =>
            saveIfChanged(
              savepoint,
              { versionId: version.id, organizationId, plugin, now },
              body,
              cut,
            ),
          ),
      );
      if (!saved) return { plugin: plugin.name, ...(await this.kept(tx, version.id, plugin)) };
      if (words.body.length < tidyLength) {
        this.logger.log(
          cutMessage(
            `the text plugin ${plugin.name} handed in for version ${version.id}`,
            words.body.length,
            tidyLength,
          ),
        );
      }
      await this.audit.record(tx, signedIn, {
        activity: 'version.text_saved',
        subject: { kind: 'document', id, name: document.title },
        details: { version: version.number, cut: words.cut },
        event: { versionId: version.id, plugin: plugin.name },
      });
      return { plugin: plugin.name, cut: words.cut, savedAt: now.toISOString() };
    });
  }

  /** Whether the text `plugin` keeps for version `versionId` was cut, and when it was saved. */
  private async kept(
    tx: Transaction,
    versionId: string,
    plugin: CallingPlugin,
  ): Promise<Omit<PluginTextSaved, 'plugin'>> {
    const [row] = await tx
      .select({ cut: documentVersionTexts.cut, savedAt: documentVersionTexts.createdAt })
      .from(documentVersionTexts)
      .where(isPluginTextOf(versionId, plugin.name));
    if (!row) throw new Error(`Plugin ${plugin.name} keeps no text for version ${versionId}`);
    return { cut: row.cut, savedAt: row.savedAt.toISOString() };
  }
}

/**
 * Saves `body` (cut or not) as `plugin`'s text for a version, indexed as file text is, in place of
 * its earlier text there unless that was the same: answers whether anything changed.
 */
async function saveIfChanged(
  tx: Transaction,
  row: { versionId: string; organizationId: string; plugin: CallingPlugin; now: Date },
  body: string,
  cut: boolean,
): Promise<boolean> {
  const saved = await tx.execute(sql`
    insert into document_version_texts as kept
      (version_id, source, plugin_name, organization_id, config, body, tsv, cut, created_at)
    values (${row.versionId}, 'plugin', ${row.plugin.name}, ${row.organizationId}, ${wordsConfig},
            ${body}::text, to_tsvector(${wordsConfig}, ${body}::text), ${cut}::boolean, ${row.now})
    on conflict (version_id, source, plugin_name) do update
      set body = excluded.body, tsv = excluded.tsv, cut = excluded.cut,
          created_at = excluded.created_at
      where (kept.body, kept.cut) is distinct from (excluded.body, excluded.cut)
    returning version_id`);
  return saved.rows.length > 0;
}
