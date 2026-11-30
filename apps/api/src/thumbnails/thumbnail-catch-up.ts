import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, inArray, isNull } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { CATCH_UP_LIMIT, VersionCatchUp } from '../queue/version-catch-up.js';
import { ThumbnailJobs, thumbnailJobNames } from './thumbnail-jobs.js';
import { thumbnailTypes } from './thumbnail-types.js';

/**
 * Queues the thumbnail of every current version that still needs one (see `VersionCatchUp`): of a
 * type that gets a thumbnail, with neither a thumbnail nor a lasting failure recorded.
 */
@Injectable()
export class ThumbnailCatchUp extends VersionCatchUp {
  constructor(database: Database, jobs: ThumbnailJobs, @Inject(CATCH_UP_LIMIT) limit: number) {
    super(database, jobs, limit, {
      logger: new Logger(thumbnailJobNames.logContext),
      name: 'Thumbnail catch-up',
      waiting: (current) =>
        and(
          inArray(current.mimeType, [...thumbnailTypes]),
          isNull(current.thumbnailKey),
          isNull(current.thumbnailFailedAt),
        ),
    });
  }
}
