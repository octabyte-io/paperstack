import { Module } from '@nestjs/common';
import { BrakeModule } from '../brake/brake.module.js';
import { PasswordsModule } from '../passwords/passwords.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { PasswordChangeController } from './password-change.controller.js';
import { PasswordChangeService } from './password-change.service.js';

/** A signed-in user changing their own password. */
@Module({
  imports: [BrakeModule, PasswordsModule, SessionsModule],
  controllers: [PasswordChangeController],
  providers: [PasswordChangeService],
})
export class PasswordChangeModule {}
