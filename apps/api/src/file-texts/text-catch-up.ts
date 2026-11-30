import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, inArray, notExists } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { documentVersionTexts } from '../database/schema/index.js';
import { CATCH_UP_LIMIT, VersionCatchUp } from '../queue/version-catch-up.js';
import { isFileTextOf } from './file-text-row.js';
import { TextJobs, textJobNames } from './text-jobs.js';
import { textTypes } from './text-types.js';

/**
 * Queues the file text of every current version not read yet (see `VersionCatchUp`): of a stored
 * type whose text is read (EML and HTML too, by stored type, whatever the upload setting is now),
 * with no `file` row of file text. Older versions are never filled in.
 */
@Injectable()
export class TextCatchUp extends VersionCatchUp {
  constructor(database: Database, jobs: TextJobs, @Inject(CATCH_UP_LIMIT) limit: number) {
    super(database, jobs, limit, {
      logger: new Logger(textJobNames.logContext),
      name: 'Text catch-up',
      waiting: (current) =>
        and(
          inArray(current.mimeType, [...textTypes]),
          notExists(
            database.db
              .select({ versionId: documentVersionTexts.versionId })
              .from(documentVersionTexts)
              .where(isFileTextOf(current.id)),
          ),
        ),
    });
  }
}
