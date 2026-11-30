import { HttpStatus, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { Brake } from '../brake/brake.js';
import { Database } from '../database/database.js';
import { users } from '../database/schema/index.js';
import { verifyPassword } from './password-hash.js';

/** Never `401`, which web reads as "your session ended": the caller stays signed in. */
const wrongCurrentPassword = () =>
  new ProblemException(
    HttpStatus.BAD_REQUEST,
    'wrong_current_password',
    'Your current password is incorrect.',
  );

/**
 * Asking a signed-in person to type their password again before a step that needs it (changing
 * the password, making an access token): every such step checks it the same way.
 */
@Injectable()
export class CurrentPassword {
  constructor(
    private readonly database: Database,
    private readonly brake: Brake,
  ) {}

  /**
   * Checks that `typed` is `user`'s current password. Refused while their email is paused for wrong
   * sign-ins; a wrong one counts with wrong sign-ins for their email and is answered
   * `400 wrong_current_password`.
   */
  async check(user: { id: string; email: string }, typed: string): Promise<void> {
    await this.brake.beforePasswordChange(user.email);
    const [found] = await this.database.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, user.id));
    if (!found) throw new Error('A signed-in user has no user row');
    // Passwords are hashed NFKC-normalized (see the password rulebook), so verify the same form.
    const current = typed.normalize('NFKC');
    if (found.passwordHash === null || !(await verifyPassword(found.passwordHash, current))) {
      await this.brake.signInFailed(user.email, user.id);
      throw wrongCurrentPassword();
    }
  }
}
