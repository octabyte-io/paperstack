import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { ListQuery } from '../api-pattern/list-page.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent, RespondsTooManyAttempts } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { AnyRole } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import {
  AccessToken,
  AccessTokenPage,
  MakeAccessTokenInput,
  NewAccessToken,
  RenameAccessTokenInput,
} from './access-tokens.schemas.js';
import { AccessTokensService } from './access-tokens.service.js';

/** The caller's own access tokens, in the organization they are signed in to. */
@InternalEndpoint('A person makes and manages their own access tokens in the browser.')
@Controller('v1/access-tokens')
export class AccessTokensController {
  constructor(private readonly tokens: AccessTokensService) {}

  @Get()
  @Endpoint({
    id: 'listAccessTokens',
    summary: 'List your access tokens',
    description:
      'Lists the caller’s own access tokens in the organization they are signed in to, newest made first, a page at a time: send the previous page’s `nextCursor` as `cursor` for the next one. Ended tokens (revoked or expired) stay listed, with their `status`, until they are swept 30 days after ending. Never the tokens themselves.',
  })
  @AnyRole()
  @Responds(AccessTokenPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: ListQuery }) query: ListQuery,
  ): Promise<AccessTokenPage> {
    return this.tokens.list(signedIn, query);
  }

  @Post()
  @Endpoint({
    id: 'makeAccessToken',
    summary: 'Make an access token',
    description:
      'Makes an access token: a secret (`pst_…`) a script sends as `Authorization: Bearer <token>`. The answer holds the token itself, this once only (it is never kept, only its hash); store it straight away. Every role may make tokens, with only the scopes their role may pick. The name is trimmed and unique among the caller’s working tokens, ignoring case; the token lasts the given number of days, or until a date at most 365 days away. The current password is checked last, and a wrong one counts with wrong sign-ins for the caller’s email.',
  })
  @AnyRole()
  @Records('access_token.created')
  @Responds(NewAccessToken, HttpStatus.CREATED)
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Some input is wrong, such as a scope the role can’t pick or a date over 365 days away (validation_failed), or the current password is wrong (wrong_current_password)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'A working token of the caller has this name, ignoring case (access_token_name_taken), or the caller already has 50 working tokens (access_token_limit_reached)',
    content: problemContent,
  })
  @RespondsTooManyAttempts(
    'Too many wrong passwords for your email: paused for 15 minutes, see Retry-After (too_many_attempts)',
  )
  make(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: MakeAccessTokenInput }) input: MakeAccessTokenInput,
  ): Promise<NewAccessToken> {
    return this.tokens.make(signedIn, input);
  }

  @Patch(':id')
  @Endpoint({
    id: 'renameAccessToken',
    summary: 'Rename an access token',
    description:
      'Renames one of the caller’s working access tokens and answers it as its lists show it. The name follows the rules for making one: trimmed, 1 to 100 characters on one line, unique among the caller’s working tokens ignoring case. Only the name can change: a token’s scopes and expiry are fixed once it is made.',
  })
  @AnyRole()
  @Records('access_token.renamed')
  @Responds(AccessToken)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'No such working token of the caller’s: unknown, ended, someone else’s or a malformed id (access_token_not_found)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'Another working token of the caller has this name, ignoring case (access_token_name_taken)',
    content: problemContent,
  })
  rename(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Body({ schema: RenameAccessTokenInput }) input: RenameAccessTokenInput,
  ): Promise<AccessToken> {
    return this.tokens.rename(signedIn, id, input);
  }

  @Delete(':id')
  @Endpoint({
    id: 'revokeAccessToken',
    summary: 'Revoke an access token',
    description:
      'Revokes one of the caller’s access tokens for good: from then on it is refused with `401 invalid_token`, like any bad token, and its name is free again. It stays listed as revoked, by the caller, until it is swept 30 days after. Revoking a token that has already ended (revoked or expired) changes nothing and answers `204` too.',
  })
  @AnyRole()
  @Records('access_token.revoked')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'No such token of the caller’s: unknown, someone else’s or a malformed id (access_token_not_found)',
    content: problemContent,
  })
  async revoke(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose, as for renaming: a malformed id answers 404 like an unknown one.
    @Param('id') id: string,
  ): Promise<void> {
    await this.tokens.revoke(signedIn, id);
  }
}
