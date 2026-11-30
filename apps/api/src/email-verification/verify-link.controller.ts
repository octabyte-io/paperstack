import { Body, Controller, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { RespondsNoContent, RespondsTooManyAttempts } from '../api-pattern/responds.js';
import { RecordsNothing } from '../audit/records.js';
import { IpBrakeGuard } from '../brake/ip-brake.guard.js';
import { Public } from '../sessions/signed-in.js';
import { ConfirmVerifyLinkInput } from './email-verification.schemas.js';
import { EmailVerificationService } from './email-verification.service.js';

/**
 * Verify links, as the user who opened one sees them: signed in or not alike. The link's token
 * always goes in the body. Tries are braked per IP, so live links can't be found by guessing.
 */
@InternalEndpoint('A person confirms their email address from a link, in the browser.')
@Controller('v1/email-verification')
@Public()
@UseGuards(IpBrakeGuard('verifyLinkIp'))
@RespondsTooManyAttempts(
  'Too many verify link tries from this IP: paused for 15 minutes, see Retry-After (too_many_attempts)',
)
export class VerifyLinkController {
  constructor(private readonly verification: EmailVerificationService) {}

  @Post('confirm')
  @Endpoint({
    id: 'confirmEmailVerification',
    summary: 'Confirm an email address',
    description:
      "Verifies the link's user, and the link stops working. A user verified earlier keeps their first date. Never sets or clears a cookie.",
  })
  @RecordsNothing()
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'The link is unknown, expired, used or replaced, all alike (verify_link_dead)',
    content: problemContent,
  })
  confirm(@Body({ schema: ConfirmVerifyLinkInput }) input: ConfirmVerifyLinkInput): Promise<void> {
    return this.verification.confirm(input.token);
  }
}
