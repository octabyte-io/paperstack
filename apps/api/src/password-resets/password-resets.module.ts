import { Module } from '@nestjs/common';
import { BrakeModule } from '../brake/brake.module.js';
import { EmailVerificationModule } from '../email-verification/email-verification.module.js';
import { PasswordsModule } from '../passwords/passwords.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { PasswordResetsController } from './password-resets.controller.js';
import { PasswordResetsService } from './password-resets.service.js';

/**
 * Reset links: a user who forgot their password asking for one by email and choosing a new
 * password with it.
 */
@Module({
  imports: [BrakeModule, EmailVerificationModule, PasswordsModule, SessionsModule],
  controllers: [PasswordResetsController],
  providers: [PasswordResetsService],
})
export class PasswordResetsModule {}
