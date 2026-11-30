import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  mixin,
  type Type,
} from '@nestjs/common';
import { Brake, type IpBrakeRule } from './brake.js';

/**
 * A guard that counts every try for its IP under `rule`, and refuses it while that IP is paused.
 * A guard runs before the body is validated, so tries the api refuses as malformed count as well.
 */
export function IpBrakeGuard(rule: IpBrakeRule): Type<CanActivate> {
  @Injectable()
  class Guard implements CanActivate {
    constructor(@Inject(Brake) private readonly brake: Brake) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
      const { ip } = context.switchToHttp().getRequest<{ ip?: string }>();
      await this.brake.beforeTryFrom(rule, ip);
      return true;
    }
  }
  return mixin(Guard);
}
