import { Module } from '@nestjs/common';
import { SightModule } from '../sight/sight.module.js';
import { TrashController } from './trash.controller.js';
import { TrashSweep } from './trash-sweep.js';
import { TrashService } from './trash.service.js';

/**
 * The trash: restoring from it here, its daily sweep, and moving to it for the modules that remove
 * documents.
 */
@Module({
  imports: [SightModule],
  controllers: [TrashController],
  providers: [TrashService, TrashSweep],
  exports: [TrashService],
})
export class TrashModule {}
