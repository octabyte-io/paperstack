import type { IncomingMessage, ServerResponse } from 'node:http';
import { Injectable } from '@nestjs/common';
import { ApiRestart } from './restart.js';
import { RestoringMode } from './restoring-mode.js';

/** Where `paperstack restore` holds the api off, through the local-only door only. */
export const holdOffPath = '/door/hold-off';

/** Where `paperstack restore` asks the api to restart, through the local-only door only. */
export const restartPath = '/door/restart';

/**
 * The two door operations `paperstack restore` uses (ADR 0151), answered by the door itself since
 * neither has a web counterpart; on the web port their paths are not found.
 *
 * - `POST /door/hold-off` holds the api off for as long as the request stays open: it answers
 *   `200` with the line `held off` at once and never ends. The hold is lifted the moment the
 *   connection closes, whatever closed it (the command done, Ctrl+C, the command dying).
 * - `POST /door/restart` answers `202` with the line `restarting` at once and never ends; the api's
 *   process ends on purpose the moment the connection closes (the command done or dying). So the
 *   command run with `docker compose exec api` prints its result and exits before the api's
 *   container stops, which would otherwise kill it mid-way.
 */
@Injectable()
export class RestoreDoor {
  constructor(
    private readonly restoring: RestoringMode,
    private readonly restart: ApiRestart,
  ) {}

  /** Answers `request` when it is one of the restore's operations; `false` leaves it to the api. */
  answers(request: IncomingMessage, response: ServerResponse): boolean {
    if (request.method !== 'POST') return false;
    if (request.url === holdOffPath) {
      response.once('close', this.restoring.holdOff());
      response.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      response.write('held off\n');
      return true;
    }
    if (request.url === restartPath) {
      response.once('close', () => {
        this.restart.now();
      });
      response.writeHead(202, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      response.write('restarting\n');
      return true;
    }
    return false;
  }
}
