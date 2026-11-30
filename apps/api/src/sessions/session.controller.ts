import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { PersonOnly } from '../api-pattern/not-for-plugins.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { IpBrakeGuard } from '../brake/ip-brake.guard.js';
import { AnyRole } from '../roles/actions.js';
import { type CookieRequest, SessionCookie, type SignInRequest } from './session-cookie.js';
import { Me, SessionListQuery, SessionPage, SignedInAs, SignInInput } from './sessions.schemas.js';
import { SessionsService } from './sessions.service.js';
import { Public, SignedIn, type SignedInContext } from './signed-in.js';

/** Signing in, who is signed in, and the browsers they are signed in on. */
@Controller('v1')
export class SessionController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly cookie: SessionCookie,
  ) {}

  @Post('session')
  @Endpoint({
    id: 'signIn',
    summary: 'Sign in',
    description:
      'Signs in with email and password: sets the session cookie and says who is signed in.',
  })
  @InternalEndpoint('Signing in happens in the browser.')
  @Public()
  @Records('user.signed_in', 'user.sign_in_failed')
  @UseGuards(IpBrakeGuard('signInIp'))
  @Header('cache-control', 'no-store')
  @Responds(SignedInAs)
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Email or password is incorrect (invalid_credentials)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'Right password, but the membership is deactivated (membership_deactivated)',
    content: problemContent,
  })
  async signIn(
    @Body({ schema: SignInInput }) input: SignInInput,
    @Req() request: SignInRequest,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<SignedInAs> {
    const session = await this.sessions.signIn(input, this.cookie.originOf(request));
    this.cookie.writeOnSignIn(request, response, session);
    return session.signedInAs;
  }

  @Delete('session')
  @Endpoint({
    id: 'signOut',
    summary: 'Sign out',
    description:
      'Signs out: ends the session on the server, so a copy of the cookie stops working too.',
  })
  @InternalEndpoint('Signing out ends the browser session.')
  @AnyRole()
  @Records('user.signed_out')
  @RespondsNoContent()
  async signOut(
    @SignedIn() signedIn: SignedInContext,
    @Req() request: CookieRequest,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<void> {
    await this.sessions.signOut(signedIn);
    this.cookie.clear(request, response);
  }

  @Get('me')
  @Endpoint({
    id: 'getMe',
    summary: 'Get who is calling',
    area: 'Me',
    description:
      'Answers who is calling: the user, their membership with its role, their organization, their level at the top, and every action they may take.',
  })
  @AnyRole()
  @PersonOnly()
  @Responds(Me)
  me(@SignedIn() signedIn: SignedInContext): Promise<Me> {
    return this.sessions.describe(signedIn);
  }

  @Get('sessions')
  @Endpoint({
    id: 'listSessions',
    summary: 'List your sessions',
    description:
      "Lists the browsers you are signed in on right now, a page at a time: this browser first (`current: true`), then the others by when they were last active, newest first. Send the previous page's `nextCursor` as `cursor` for the next one.",
  })
  @InternalEndpoint('Browser sessions are managed in the browser only.')
  @AnyRole()
  @Responds(SessionPage)
  listSessions(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: SessionListQuery }) query: SessionListQuery,
  ): Promise<SessionPage> {
    return this.sessions.list(signedIn, query);
  }

  @Delete('sessions/:id')
  @Endpoint({
    id: 'endSession',
    summary: 'Sign out another browser',
    description: "Signs out one of the caller's other browsers. Cookies are left alone.",
  })
  @InternalEndpoint('Browser sessions are managed in the browser only.')
  @AnyRole()
  @Records('user.other_sessions_signed_out')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such live session of the caller's: unknown, ended, expired, someone else's or a malformed id (session_not_found)",
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The asking session itself; sign out here with DELETE /api/v1/session (session_is_current)',
    content: problemContent,
  })
  async endOne(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<void> {
    await this.sessions.endOtherSession(signedIn, id);
  }

  @Delete('sessions')
  @Endpoint({
    id: 'endOtherSessions',
    summary: 'Sign out all other browsers',
    description:
      "Signs out all of the caller's other browsers: ends every session of theirs except the asking one, which stays signed in. To sign out here too, use DELETE /api/v1/session.",
  })
  @InternalEndpoint('Browser sessions are managed in the browser only.')
  @AnyRole()
  @Records('user.other_sessions_signed_out')
  @RespondsNoContent()
  async endOthers(@SignedIn() signedIn: SignedInContext): Promise<void> {
    await this.sessions.endOtherSessions(signedIn);
  }
}
