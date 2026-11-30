import { Module } from '@nestjs/common';
import { SightModule } from '../sight/sight.module.js';
import { TrashModule } from '../trash/trash.module.js';
import { FolderAccessController } from './folder-access.controller.js';
import { FolderAccessService } from './folder-access.service.js';
import { FoldersController } from './folders.controller.js';
import { FoldersService } from './folders.service.js';

/**
 * Folders: the organization's tree of named places holding documents, and who has access to each;
 * deleting one trashes its documents.
 */
@Module({
  imports: [SightModule, TrashModule],
  controllers: [FoldersController, FolderAccessController],
  providers: [FoldersService, FolderAccessService],
  exports: [FoldersService],
})
export class FoldersModule {}
