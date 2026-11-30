import { Injectable } from '@nestjs/common';
import { Database } from '../database/database.js';
import { VersionJobHandler } from '../queue/version-job-handler.js';
import { TextJobs } from './text-jobs.js';

/** The `search-text` handler: queues reading each new file's text (see `VersionJobHandler`). */
@Injectable()
export class SearchTextHandler extends VersionJobHandler {
  constructor(database: Database, jobs: TextJobs) {
    super(database, jobs, 'search-text');
  }
}
