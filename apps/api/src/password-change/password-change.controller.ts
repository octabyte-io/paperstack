import { Body, Controller, HttpStatus, Put, Req, Res } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { RespondsNoContent, RespondsTooManyAttempts } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { AnyRole } from '../roles/actions.js';
import { SessionCookie, type SignInRequest } from '../sessions/session-cookie.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PasswordChangeService } from './password-change.service.js';
import { ChangePasswordInput } from './password-change.schemas.js';

/** Changing your own password while signed in. */
@InternalEndpoint('A person changes their own password in the browser.')
@Controller('v1/me/password')
export class PasswordChangeController {
  constructor(
    private readonly change: PasswordChangeService,
    private readonly cookie: SessionCookie,
  ) {}

  @Put()
  @Endpoint({
    id: 'changePassword',
    summary: 'Change your password',
    description:
      'Changes your password. The new one follows the same rules as at setup, must differ from the current one and must not be your email; those are checked before the current password is. Every other session of yours ends, any reset link of yours stops working, and this browser stays signed in on a brand-new session (a new cookie). A "password changed" email follows when email is set up. Wrong current passwords count with wrong sign-ins for your email.',
  })
  @AnyRole()
  @Records('user.password_changed')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'The new password breaks a rule (validation_failed), or the current password is wrong (wrong_current_password); you stay signed in',
    content: problemContent,
  })
  @RespondsTooManyAttempts(
    'Too many wrong passwords for your email: paused for 15 minutes, see Retry-After; you stay signed in (too_many_attempts)',
  )
  async changePassword(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: ChangePasswordInput }) input: ChangePasswordInput,
    @Req() request: SignInRequest,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<void> {
    const session = await this.change.change(signedIn, input, this.cookie.originOf(request));
    this.cookie.write(request, response, session.token, session.expiresAt, session.createdAt);
  }
}
