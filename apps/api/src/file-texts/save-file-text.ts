import type { Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { firstCharacters } from '@paperstack/document-rules';
import { versionTextLimits } from '@paperstack/limits';
import { type AuditRecorder, bySystem } from '../audit/recorder.js';
import type { Transaction } from '../database/database.js';
import { documents, documentVersions } from '../database/schema/index.js';
import { failsWith } from '../database/violates.js';
import { tidyText } from './tidy-text.js';

/**
 * The text search configuration file text and plugin text are split with: `search_words`
 * (`unaccent`, then `simple`), the one search ranks names with.
 */
export const wordsConfig = sql`'public.search_words'::regconfig`;

/** Postgres's "program limit exceeded": here, a `tsvector` over 1 MB. */
const tooLong = '54000';

/** Postgres's "foreign key violation": here, the version vanished while its file was read. */
const versionGone = '23503';

/**
 * A version's file text to save: the text taken from its file, the stored type it came from, and
 * whether the reader already cut it at its output cap.
 */
export interface FileTextToSave {
  versionId: string;
  text: string;
  mimeType: string;
  cutByReader?: boolean;
}

/** Words as kept: the tidied text, perhaps cut, and whether it is shorter than the text given. */
interface KeptWords {
  body: string;
  cut: boolean;
}

/**
 * Keeps `text`, taken from a file of stored type `mimeType`, as words: tidied (see `tidyText`) and
 * cut to its first `versionTextLimits.mostCharacters` characters, then handed to `save`, which saves them and has Postgres
 * index them in one statement. If Postgres refuses the words as too many for one `tsvector`
 * (`54000`), the text is halved and handed to `save` again at once. Answers what `save` answered,
 * the words it was last handed, and the tidied text's length, so a cut can be logged.
 */
export async function keepWords<T>(
  {
    text,
    mimeType,
    cutByReader = false,
  }: { text: string; mimeType: string; cutByReader?: boolean },
  save: (words: KeptWords) => Promise<T>,
): Promise<{ saved: T; words: KeptWords; tidyLength: number }> {
  const tidy = tidyText(text, mimeType);
  let body = firstCharacters(tidy, versionTextLimits.mostCharacters);
  for (;;) {
    const words = { body, cut: cutByReader || body.length < tidy.length };
    try {
      return { saved: await save(words), words, tidyLength: tidy.length };
    } catch (error) {
      if (!failsWith(error, tooLong) || body.length === 0) throw error;
      body = firstCharacters(body, Math.floor(body.length / 2));
    }
  }
}

/** Says, in words for the log, that `of` was cut to `kept` of its `length` characters. */
export const cutMessage = (of: string, kept: number, length: number): string =>
  `Cut ${of} to its first ${kept.toLocaleString('en-US')} of ${length.toLocaleString('en-US')} characters.`;

/** How reading a version's file text ended, as `version.text_read` says it. */
type TextReadState = 'read' | 'failed';

/**
 * Records `version.text_read` (ADR 0121) in `tx`, the transaction that just saved version
 * `versionId`'s file text row: by System, about its document, sending the event of that name.
 */
async function recordTextRead(
  tx: Transaction,
  recorder: AuditRecorder,
  versionId: string,
  state: TextReadState,
): Promise<void> {
  const [version] = await tx
    .select({
      organizationId: documentVersions.organizationId,
      number: documentVersions.versionNumber,
      documentId: documents.id,
      title: documents.title,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(eq(documentVersions.id, versionId));
  if (!version) throw new Error(`Version ${versionId} vanished as its file text was saved`);
  await recorder.record(tx, bySystem(version.organizationId), {
    activity: 'version.text_read',
    subject: { kind: 'document', id: version.documentId, name: version.title },
    details: { version: version.number, state },
    event: { versionId, state },
  });
}

/**
 * Saves a version's file text (its `file` row, ADR 0027), kept as {@link keepWords} keeps words,
 * indexed by Postgres as `to_tsvector('search_words', body)`, so `body` is always exactly what
 * `tsv` indexes. The row keeps whether the text was cut, here or by the reader; why and where is
 * only logged. Saving it records `version.text_read` with state `read` through `recorder`, in the
 * same transaction. Does nothing when the version has its row already, or is gone (deleted for
 * good while it was read).
 */
export async function saveFileText(
  db: NodePgDatabase,
  recorder: AuditRecorder,
  { versionId, text, mimeType, cutByReader }: FileTextToSave,
  logger: Pick<Logger, 'log'>,
): Promise<void> {
  try {
    const { words, tidyLength } = await db.transaction(async (tx) => {
      const kept = await keepWords({ text, mimeType, cutByReader }, ({ body, cut }) =>
        // A savepoint, so that words Postgres refuses as too many leave the transaction usable.
        tx.transaction((savepoint) =>
          savepoint.execute(sql`
            insert into document_version_texts (version_id, source, organization_id, config, body, tsv, cut)
            select id, 'file', organization_id, ${wordsConfig}, read.body, to_tsvector(${wordsConfig}, read.body), ${cut}::boolean
            from document_versions, (select ${body}::text as body) as read
            where id = ${versionId}
            on conflict do nothing
            returning version_id`),
        ),
      );
      if (kept.saved.rows.length > 0) await recordTextRead(tx, recorder, versionId, 'read');
      return kept;
    });
    if (words.body.length < tidyLength) {
      logger.log(
        cutMessage(`the file text of version ${versionId}`, words.body.length, tidyLength),
      );
    }
  } catch (error) {
    if (!failsWith(error, versionGone)) throw error;
  }
}

/**
 * Saves that reading a version's file failed for good: a `file` row with `failed_at` set, an empty
 * `body` and no `tsv`, so it never matches and is not read again. Saving it records
 * `version.text_read` with state `failed` through `recorder`, in the same transaction. Does nothing
 * when the version has its row already, or is gone.
 */
export async function saveFailedFileText(
  db: NodePgDatabase,
  recorder: AuditRecorder,
  versionId: string,
  failedAt: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    const saved = await tx.execute(sql`
      insert into document_version_texts (version_id, source, organization_id, config, body, failed_at)
      select id, 'file', organization_id, ${wordsConfig}, '', ${failedAt}
      from document_versions
      where id = ${versionId}
      on conflict do nothing
      returning version_id`);
    if (saved.rows.length > 0) await recordTextRead(tx, recorder, versionId, 'failed');
  });
}
