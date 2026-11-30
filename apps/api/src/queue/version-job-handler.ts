import { and, eq } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { documentVersions } from '../database/schema/index.js';
import type { EventHandler } from '../events/event-handler.js';
import type { StoredEvent } from '../events/event-shapes.js';
import type { VersionJobs } from './version-jobs.js';

/** The events that bring a new file: a new document's first version, or a new or restored one. */
type NewFile = 'document.created' | 'version.created';

/**
 * Starts one kind of version job (thumbnail, file text) when a new file is saved (see the ADR on
 * file text and thumbnails being started by version events). It looks up the version the event
 * names: gone, it is done; of a type that gets no such job, done with nothing queued; otherwise it
 * queues the job as a fresh one, ahead of the catch-up's, even when the document is in the trash
 * by now (the trash keeps both). The job id is the version's, so a second delivery, the catch-up
 * or a job left from before never queue it twice. A queue it can't reach throws: a failed try,
 * tried again later.
 */
export abstract class VersionJobHandler implements EventHandler<NewFile> {
  readonly wants = ['document.created', 'version.created'] as const;

  constructor(
    private readonly database: Database,
    private readonly jobs: VersionJobs,
    /** The handler's fixed name, such as `thumbnail`. */
    readonly name: string,
  ) {}

  async handle(event: StoredEvent<NewFile>): Promise<void> {
    const [version] = await this.database.db
      .select({ id: documentVersions.id, mimeType: documentVersions.mimeType })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.id, event.data.versionId),
          eq(documentVersions.organizationId, event.organizationId),
        ),
      );
    if (!version) return;
    await this.jobs.add(version);
  }
}
