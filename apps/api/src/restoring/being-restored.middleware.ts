import { HttpStatus, Injectable, type NestMiddleware } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { cameThroughDoor } from '../local-door/local-door.js';
import { probePaths } from '../logging/request-id.js';
import { RestoringMode } from './restoring-mode.js';

/** What the middleware reads of a request: the address it asked for. */
interface AskedRequest {
  originalUrl: string;
}

/**
 * While the api is held off for a restore, answers every request `503 being_restored` before
 * anything else reads it: people, access tokens, plugins and signed-out visitors alike. Health
 * and readiness still answer, so Compose leaves the api running, and so does the local-only door.
 */
@Injectable()
export class BeingRestoredMiddleware implements NestMiddleware<AskedRequest> {
  constructor(private readonly restoring: RestoringMode) {}

  use(request: AskedRequest, _: unknown, next: () => void): void {
    const path = request.originalUrl.split('?')[0] ?? '';
    if (this.restoring.heldOff && !probePaths.has(path) && !cameThroughDoor(request)) {
      throw new ProblemException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'being_restored',
        'PaperStack is being restored. Try again in a few minutes.',
      );
    }
    next();
  }
}
