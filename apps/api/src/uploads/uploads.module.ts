import { type DynamicModule, Module } from '@nestjs/common';
import { SightModule } from '../sight/sight.module.js';
import { DuplicateFinder } from './duplicate-finder.js';
import type { AllowedTypes } from './known-types.js';
import { UploadLimit } from './upload-limit.js';
import { UploadsController } from './uploads.controller.js';

/**
 * The upload limits and the duplicate finder, for every module that receives uploads and for
 * clients asking for them.
 */
@Module({})
export class UploadsModule {
  /** Makes the one {@link UploadLimit} and the {@link DuplicateFinder} available to every module. */
  static forRoot(maxSizeMegabytes: number, allowedTypes: AllowedTypes): DynamicModule {
    return {
      module: UploadsModule,
      global: true,
      imports: [SightModule],
      controllers: [UploadsController],
      providers: [
        { provide: UploadLimit, useValue: new UploadLimit(maxSizeMegabytes, allowedTypes) },
        DuplicateFinder,
      ],
      exports: [UploadLimit, DuplicateFinder],
    };
  }
}
