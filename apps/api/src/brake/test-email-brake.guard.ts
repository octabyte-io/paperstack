import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { signedInOf } from '../sessions/signed-in.js';
import { Brake } from './brake.js';

/**
 * Counts every test email for the user sending it, and refuses it while they are paused. A guard
 * runs after the signed-in check and before the body is validated, so malformed tries count too.
 */
@Injectable()
export class TestEmailBrakeGuard implements CanActivate {
  constructor(private readonly brake: Brake) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user } = signedInOf(context.switchToHttp().getRequest<object>());
    await this.brake.beforeTestEmail(user.id);
    return true;
  }
}
