import { Body, Controller, Header, HttpStatus, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsTooManyAttempts } from '../api-pattern/responds.js';
import { Records, RecordsNothing } from '../audit/records.js';
import { IpBrakeGuard } from '../brake/ip-brake.guard.js';
import { SessionCookie, type SignInRequest } from '../sessions/session-cookie.js';
import { SignedInAs } from '../sessions/sessions.schemas.js';
import { Public } from '../sessions/signed-in.js';
import { InviteAcceptService } from './invite-accept.service.js';
import { AcceptInviteInput, InviteLookup, LookUpInviteInput } from './invites.schemas.js';

/**
 * Invites, as the invited person sees them, signed out: the link's token always goes in the body.
 * Any link that is unknown, expired, cancelled, used or replaced answers `404 invite_link_dead`.
 * Lookup and accept tries share one brake per IP, so live links can't be found by guessing.
 */
@InternalEndpoint('A person accepts an invite in the browser, signed out.')
@Controller('v1/invites')
@Public()
@UseGuards(IpBrakeGuard('inviteIp'))
@RespondsTooManyAttempts(
  'Too many lookup or accept tries from this IP: paused for 15 minutes, see Retry-After (too_many_attempts)',
)
export class InviteAcceptController {
  constructor(
    private readonly invites: InviteAcceptService,
    private readonly cookie: SessionCookie,
  ) {}

  @Post('lookup')
  @Endpoint({
    id: 'lookUpInvite',
    summary: 'Look up an invite link',
    description:
      "What an invite link's page shows: the organization, the email and who made the link.",
  })
  @RecordsNothing()
  @Header('cache-control', 'no-store')
  @Responds(InviteLookup)
  lookUp(@Body({ schema: LookUpInviteInput }) input: LookUpInviteInput): Promise<InviteLookup> {
    return this.invites.lookUp(input.token);
  }

  @Post('accept')
  @Endpoint({
    id: 'acceptInvite',
    summary: 'Accept an invite',
    description:
      'Joins the organization with the link, which then stops working, and signs in as the new user: any session this browser had ends, the session cookie is set, and the answer is the same as `GET /api/v1/me`. The password follows the same rules as at setup, and must not be the email.',
  })
  @Records('invite.accepted')
  @Header('cache-control', 'no-store')
  @Responds(SignedInAs)
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The email is already a user (already_on_team), or a deactivated person here (already_on_team_deactivated); the link keeps working',
    content: problemContent,
  })
  async accept(
    @Body({ schema: AcceptInviteInput }) input: AcceptInviteInput,
    @Req() request: SignInRequest,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<SignedInAs> {
    const session = await this.invites.accept(input, this.cookie.originOf(request));
    this.cookie.writeOnSignIn(request, response, session);
    return session.signedInAs;
  }
}
