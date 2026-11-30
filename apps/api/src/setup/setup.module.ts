import { Module } from '@nestjs/common';
import { BrakeModule } from '../brake/brake.module.js';
import { SetupCode } from './setup-code.js';
import { SetupNotDoneGuard } from './setup-not-done.guard.js';
import { SetupController } from './setup.controller.js';
import { SetupService } from './setup.service.js';

@Module({
  imports: [BrakeModule],
  controllers: [SetupController],
  providers: [SetupService, SetupCode, SetupNotDoneGuard],
})
export class SetupModule {}
