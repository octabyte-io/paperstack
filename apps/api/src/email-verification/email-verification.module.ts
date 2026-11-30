import { Module } from '@nestjs/common';
import { BrakeModule } from '../brake/brake.module.js';
import { EmailVerificationController } from './email-verification.controller.js';
import { EmailVerificationService } from './email-verification.service.js';
import { VerifyLinkController } from './verify-link.controller.js';

/** Verify email: proving a user's address is theirs with an emailed link. */
@Module({
  imports: [BrakeModule],
  controllers: [EmailVerificationController, VerifyLinkController],
  providers: [EmailVerificationService],
  exports: [EmailVerificationService],
})
export class EmailVerificationModule {}
