import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { cameThroughDoor } from './local-door.js';

/**
 * Lets a request in only when it came through the local-only door (ADR 0087), decided by the
 * listener it arrived on: on the web port the endpoint answers `403 not_allowed`, whatever the
 * request says, before its input is read.
 */
@Injectable()
export class ThroughDoorOnly implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!cameThroughDoor(context.switchToHttp().getRequest<object>())) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        'not_allowed',
        'This can only be done with paperstack on the server.',
      );
    }
    return true;
  }
}
