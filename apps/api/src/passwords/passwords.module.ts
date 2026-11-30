import { Module } from '@nestjs/common';
import { BrakeModule } from '../brake/brake.module.js';
import { CurrentPassword } from './current-password.js';
import { PasswordChangedNotice } from './password-changed-notice.js';

/**
 * What every way of changing a password shares, the password-changed notice, and the check of a
 * signed-in person's current password every step that asks for it again makes.
 */
@Module({
  imports: [BrakeModule],
  providers: [PasswordChangedNotice, CurrentPassword],
  exports: [PasswordChangedNotice, CurrentPassword],
})
export class PasswordsModule {}
