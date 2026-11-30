import { Injectable } from '@nestjs/common';
import { Database } from '../database/database.js';
import { VersionJobHandler } from '../queue/version-job-handler.js';
import { ThumbnailJobs } from './thumbnail-jobs.js';

/** The `thumbnail` handler: queues each new file's thumbnail (see `VersionJobHandler`). */
@Injectable()
export class ThumbnailHandler extends VersionJobHandler {
  constructor(database: Database, jobs: ThumbnailJobs) {
    super(database, jobs, 'thumbnail');
  }
}
