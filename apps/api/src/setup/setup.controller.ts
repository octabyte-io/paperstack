import { Body, Controller, Get, HttpStatus, Ip, Post, Req, UseGuards } from '@nestjs/common';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { NotFloodLimited } from '../flood-limit/flood-limit.js';
import { ThroughDoorOnly } from '../local-door/through-door-only.guard.js';
import { Public, requestOrigin } from '../sessions/signed-in.js';
import { SetupNotDoneGuard } from './setup-not-done.guard.js';
import {
  FinishSetupInput,
  FinishSetupResult,
  ServerSetupInput,
  SetupState,
} from './setup.schemas.js';
import { SetupService } from './setup.service.js';

/**
 * Public: whether this install is set up, and finishing setup with the setup code, or without it
 * from the server's own command line.
 */
@Public()
@InternalEndpoint(
  'First-run setup happens in the browser or on the server, before anyone can make an access token.',
)
@Controller('v1/setup')
export class SetupController {
  constructor(private readonly setupService: SetupService) {}

  @Get()
  @Endpoint({
    id: 'getSetupState',
    summary: 'Get whether setup is done',
    description:
      'Answers whether this install is set up yet. Never flood-limited, as web asks on every page.',
  })
  // Web asks on every page whether setup is done, so this must never fail.
  @NotFloodLimited()
  @Responds(SetupState)
  async state(): Promise<SetupState> {
    return { done: await this.setupService.isDone() };
  }

  @Post()
  @Endpoint({
    id: 'finishSetup',
    summary: 'Finish setup',
    description: 'Creates the organization and its owner. Does not sign the owner in.',
  })
  @UseGuards(SetupNotDoneGuard)
  @Records('organization.set_up')
  @Responds(FinishSetupResult, HttpStatus.CREATED)
  finish(
    @Body({ schema: FinishSetupInput }) input: FinishSetupInput,
    @Ip() clientIp: string,
    @Req() request: Parameters<typeof requestOrigin>[0],
  ): Promise<FinishSetupResult> {
    return this.setupService.finish(input, clientIp, requestOrigin(request));
  }

  @Post('from-server')
  @Endpoint({
    id: 'finishSetupFromServer',
    summary: 'Finish setup from the server',
    description:
      'For `paperstack setup` only, through the local-only door: creates the organization and its owner without the setup code, marked as from the command line. Refused on the web port.',
  })
  @UseGuards(ThroughDoorOnly, SetupNotDoneGuard)
  @Records('organization.set_up')
  @Responds(FinishSetupResult, HttpStatus.CREATED)
  finishFromServer(
    @Body({ schema: ServerSetupInput }) input: ServerSetupInput,
  ): Promise<FinishSetupResult> {
    return this.setupService.finishFromServer(input);
  }
}
