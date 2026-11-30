import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent, RespondsTooManyAttempts } from '../api-pattern/responds.js';
import { Records, RecordsNothing } from '../audit/records.js';
import { IpBrakeGuard } from '../brake/ip-brake.guard.js';
import type { SignInRequest } from '../sessions/session-cookie.js';
import { Public, requestOrigin } from '../sessions/signed-in.js';
import {
  CompleteResetInput,
  LookUpResetLinkInput,
  RequestResetLinkInput,
  ResetLinkLookup,
} from './password-resets.schemas.js';
import { PasswordResetsService } from './password-resets.service.js';

/** How a dead reset link is answered, alike whatever made it dead. */
const resetLinkDeadResponse = {
  status: HttpStatus.NOT_FOUND,
  description:
    "The link is unknown, expired, used, replaced, or its user isn't active: all alike (reset_link_dead)",
  content: problemContent,
};

/**
 * Reset links, for a user who forgot their password, signed out. Every try counts on one brake
 * per IP, apart from sign-in's, so links can't be found by guessing nor inboxes flooded from one
 * place.
 */
@InternalEndpoint('A person resets a forgotten password in the browser, signed out.')
@Controller('v1/password-resets')
@Public()
@UseGuards(IpBrakeGuard('resetIp'))
@RespondsTooManyAttempts(
  'Too many reset link tries from this IP, or requests for this email: paused for 15 minutes, see Retry-After (too_many_attempts)',
)
export class PasswordResetsController {
  constructor(private readonly resets: PasswordResetsService) {}

  @Post()
  @Endpoint({
    id: 'requestPasswordReset',
    summary: 'Ask for a password reset link',
    description:
      'Asks for a reset link for an email. The answer is the same whether or not the email has an account, and comes before anything is looked up: only an active user then gets the reset email, with a link that works once, for 1 hour, and replaces their older one. 3 requests per email in 15 minutes.',
  })
  @RecordsNothing()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiResponse({ status: HttpStatus.ACCEPTED, description: 'Accepted' })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      "Email isn't set up on this server, so no reset email can be sent (email_not_set_up)",
    content: problemContent,
  })
  request(@Body({ schema: RequestResetLinkInput }) input: RequestResetLinkInput): Promise<void> {
    return this.resets.request(input.email);
  }

  @Post('lookup')
  @Endpoint({
    id: 'lookUpPasswordReset',
    summary: 'Look up a password reset link',
    description:
      "What the set-new-password page shows: the email whose password a live link resets. Never spends the link, so a mail scanner opening it can't use it up. Works whether or not email is set up.",
  })
  @RecordsNothing()
  @Header('cache-control', 'no-store')
  @Responds(ResetLinkLookup)
  @ApiResponse(resetLinkDeadResponse)
  lookUp(
    @Body({ schema: LookUpResetLinkInput }) input: LookUpResetLinkInput,
  ): Promise<ResetLinkLookup> {
    return this.resets.lookUp(input.token);
  }

  @Post('complete')
  @Endpoint({
    id: 'completePasswordReset',
    summary: 'Set a new password with a reset link',
    description:
      'Chooses a new password with a live link, which then stops working. Every session of the user ends, all their working access tokens in every organization are revoked for good, and any sign-in pause on their email lifts; nobody is signed in, so they sign in with the new password next. The password follows the same rules as at setup, and must not be the email; one the rules refuse keeps the link working. A "password changed" email follows when email is set up.',
  })
  @Records('user.password_reset')
  @RespondsNoContent()
  @ApiResponse(resetLinkDeadResponse)
  complete(
    @Body({ schema: CompleteResetInput }) input: CompleteResetInput,
    @Req() request: SignInRequest,
  ): Promise<void> {
    return this.resets.complete(input, requestOrigin(request));
  }
}
