import { Controller, HttpStatus, Post } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { RespondsNoContent, RespondsTooManyAttempts } from '../api-pattern/responds.js';
import { RecordsNothing } from '../audit/records.js';
import { AnyRole } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { EmailVerificationService } from './email-verification.service.js';

/** Verifying your own email address. */
@InternalEndpoint('A person asks for a new verify link in the browser.')
@Controller('v1/me/email-verification')
export class EmailVerificationController {
  constructor(private readonly verification: EmailVerificationService) {}

  @Post()
  @Endpoint({
    id: 'sendEmailVerification',
    summary: 'Send a new verify link',
    description:
      'Emails you a new verify link (it replaces any older one); 5 per user in 15 minutes.',
  })
  @AnyRole()
  @RecordsNothing()
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'Already verified (already_verified), or email is not set up (email_not_set_up)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.BAD_GATEWAY,
    description: "The mail server didn't take the email (email_send_failed)",
    content: problemContent,
  })
  @RespondsTooManyAttempts(
    'Too many verify emails from this user: paused for 15 minutes, see Retry-After (too_many_attempts)',
  )
  send(@SignedIn() signedIn: SignedInContext): Promise<void> {
    return this.verification.sendLink(signedIn);
  }
}
