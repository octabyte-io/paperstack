import { Body, Controller, Get, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { RecordsNothing } from '../audit/records.js';
import { TestEmailBrakeGuard } from '../brake/test-email-brake.guard.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { EmailState, TestEmailInput, TestEmailResult } from './email.schemas.js';
import { EmailService } from './email.service.js';

/** The organization's email: whether it is set up, and sending a test email. */
@InternalEndpoint("The instance's email setup is managed in the browser only.")
@Controller('v1/email')
export class EmailController {
  constructor(private readonly email: EmailService) {}

  @Get()
  @Endpoint({
    id: 'getEmailState',
    summary: 'Get the email setup',
    description: 'Whether email is set up and the settings the api read.',
  })
  @Needs('email.sendTest')
  @Responds(EmailState)
  state(@SignedIn() signedIn: SignedInContext): Promise<EmailState> {
    return this.email.state(signedIn);
  }

  @Post('test')
  @Endpoint({
    id: 'sendTestEmail',
    summary: 'Send a test email',
    description: 'Sends a test email to the given address right away; 5 per user in 10 minutes.',
  })
  @Needs('email.sendTest')
  @RecordsNothing()
  @UseGuards(TestEmailBrakeGuard)
  @Responds(TestEmailResult)
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description: 'Too many test emails from this user lately (too_many_test_emails)',
    headers: {
      'retry-after': {
        description: 'Seconds until test emails are let through again',
        schema: { type: 'integer' },
      },
    },
    content: problemContent,
  })
  sendTest(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: TestEmailInput }) input: TestEmailInput,
  ): Promise<TestEmailResult> {
    return this.email.sendTest(signedIn, input);
  }
}
