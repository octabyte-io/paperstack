import { Module } from '@nestjs/common';
import { SightModule } from '../sight/sight.module.js';
import { FieldOptionsController } from './field-options.controller.js';
import { FieldOptionsService } from './field-options.service.js';
import { FieldsController } from './fields.controller.js';
import { FieldsService } from './fields.service.js';

/** The organization's fields: named blanks everyone fills in on documents, and their options. */
@Module({
  imports: [SightModule],
  controllers: [FieldsController, FieldOptionsController],
  providers: [FieldsService, FieldOptionsService],
})
export class FieldsModule {}
