import { Global, Module } from '@nestjs/common';
import { FILE_DELETES_EVERY, FilesToDelete } from './files-to-delete.js';

/** Files waiting to be deleted, and their background clean-up, for every module that removes files. */
@Global()
@Module({
  providers: [{ provide: FILE_DELETES_EVERY, useValue: 5 * 60 * 1000 }, FilesToDelete],
  exports: [FilesToDelete],
})
export class FileDeletesModule {}
