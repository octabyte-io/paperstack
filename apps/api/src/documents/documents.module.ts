import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import type { StorageProvider } from '@paperstack/storage';
import { Database } from '../database/database.js';
import { FoldersModule } from '../folders/folders.module.js';
import { SightModule } from '../sight/sight.module.js';
import { STORAGE } from '../storage/storage.module.js';
import { TrashModule } from '../trash/trash.module.js';
import { UploadLimit } from '../uploads/upload-limit.js';
import { DocumentAccessController } from './document-access.controller.js';
import { DocumentAccessService } from './document-access.service.js';
import { DocumentTagsService } from './document-tags.service.js';
import { DocumentValuesService } from './document-values.service.js';
import { DocumentVersionsController } from './document-versions.controller.js';
import { DocumentVersionsService } from './document-versions.service.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { FileTextController } from './file-text.controller.js';
import { FileTextService } from './file-text.service.js';
import { PluginTextController } from './plugin-text.controller.js';
import { PluginTextService } from './plugin-text.service.js';
import { UploadStorage } from './upload-storage.js';
import { VersionThumbnailController } from './version-thumbnail.controller.js';
import { VersionThumbnailService } from './version-thumbnail.service.js';

/**
 * Documents: uploading a file as a new document or a new version of one, listing them, tagging
 * them, filling in their values, setting who has access to one, moving one to the trash, and
 * serving its versions' thumbnails and file text.
 */
@Module({
  imports: [
    FoldersModule,
    SightModule,
    TrashModule,
    MulterModule.registerAsync({
      inject: [STORAGE, Database, UploadLimit],
      useFactory: (storage: StorageProvider, database: Database, limit: UploadLimit) => ({
        storage: new UploadStorage(storage, database, limit.allowedTypes),
        // The size limit's second check, for requests that don't announce their length.
        limits: { files: 1, fields: 0, fileSize: limit.maxSizeBytes },
        // Path parts are stripped by the api's own name rules, which also refuse `.` and `..`.
        preservePath: true,
        defParamCharset: 'utf8',
      }),
    }),
  ],
  controllers: [
    DocumentsController,
    DocumentAccessController,
    DocumentVersionsController,
    VersionThumbnailController,
    FileTextController,
    PluginTextController,
  ],
  providers: [
    DocumentsService,
    DocumentAccessService,
    DocumentTagsService,
    DocumentValuesService,
    DocumentVersionsService,
    VersionThumbnailService,
    FileTextService,
    PluginTextService,
  ],
  exports: [DocumentsService],
})
export class DocumentsModule {}
