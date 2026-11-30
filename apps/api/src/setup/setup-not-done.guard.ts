import { type CanActivate, Injectable } from '@nestjs/common';
import { setupAlreadyDone, SetupService } from './setup.service.js';

/**
 * Answers `409 setup_already_done` once setup is done. A guard runs before input is checked, so a
 * finished install reveals nothing about its input rules.
 */
@Injectable()
export class SetupNotDoneGuard implements CanActivate {
  constructor(private readonly setupService: SetupService) {}

  async canActivate(): Promise<boolean> {
    if (await this.setupService.isDone()) throw setupAlreadyDone();
    return true;
  }
}
