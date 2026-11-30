import { Module } from '@nestjs/common';
import { SightModule } from '../sight/sight.module.js';
import { TagsController } from './tags.controller.js';
import { TagsService } from './tags.service.js';

/** The organization's shared tags. */
@Module({
  imports: [SightModule],
  controllers: [TagsController],
  providers: [TagsService],
})
export class TagsModule {}
