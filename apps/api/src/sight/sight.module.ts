import { Module } from '@nestjs/common';
import { SightService } from './sight.service.js';

/** Sight: who can see which folder, worked out per request for the modules that read or change them. */
@Module({
  providers: [SightService],
  exports: [SightService],
})
export class SightModule {}
