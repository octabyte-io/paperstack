import { Controller, Delete, Get, HttpStatus, Param, Query } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import {
  OrganizationAccessTokenPage,
  OrganizationAccessTokensQuery,
  RevokeAllAccessTokensQuery,
} from './access-tokens.schemas.js';
import { OrganizationAccessTokensService } from './organization-access-tokens.service.js';

/**
 * Every access token in the caller's organization, for its Owner and Admins: apart from the own
 * token endpoints, so each endpoint names one action.
 */
@InternalEndpoint('Owners and Admins review and revoke access tokens in the browser.')
@Controller('v1/organization/access-tokens')
export class OrganizationAccessTokensController {
  constructor(private readonly tokens: OrganizationAccessTokensService) {}

  @Get()
  @Endpoint({
    id: 'listOrganizationAccessTokens',
    summary: "List everyone's access tokens",
    description:
      'Lists every access token in the caller’s organization, whoever made it, newest made first, a page at a time: send the previous page’s `nextCursor` as `cursor` for the next one. `person`, a membership id, lists only that person’s tokens. Each token says whose it is. Ended tokens (revoked or expired) stay listed, with their `status`, until they are swept 30 days after ending. Never the tokens themselves or their hashes.',
  })
  @Needs('accessTokens.manageAll')
  @Responds(OrganizationAccessTokenPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: OrganizationAccessTokensQuery }) query: OrganizationAccessTokensQuery,
  ): Promise<OrganizationAccessTokenPage> {
    return this.tokens.list(signedIn, query);
  }

  @Delete(':id')
  @Endpoint({
    id: 'revokeOrganizationAccessToken',
    summary: "Revoke anyone's access token",
    description:
      'Revokes any access token in the caller’s organization for good, the Owner’s included: from then on it is refused with `401 invalid_token`. The token’s user is emailed, naming the token and who revoked it, unless they are the caller. Revoking a token that has already ended (revoked or expired) changes nothing and answers `204` too.',
  })
  @Needs('accessTokens.manageAll')
  @Records('access_token.revoked')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'No such token in the caller’s organization: unknown, another organization’s or a malformed id (access_token_not_found)',
    content: problemContent,
  })
  async revoke(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<void> {
    await this.tokens.revoke(signedIn, id);
  }

  @Delete()
  @Endpoint({
    id: 'revokeAllAccessTokensOfPerson',
    summary: "Revoke all of a person's access tokens",
    description:
      'Revokes every working access token of one person (`person`, a membership id) in the caller’s organization for good, and emails them one list of every token revoked, unless they are the caller. A person with no working tokens is fine too: nothing changes.',
  })
  @Needs('accessTokens.manageAll')
  @Records('access_token.all_revoked', 'access_token.revoked')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'No such person on the caller’s team: unknown, another organization’s or a malformed id (membership_not_found)',
    content: problemContent,
  })
  async revokeAll(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: RevokeAllAccessTokensQuery }) query: RevokeAllAccessTokensQuery,
  ): Promise<void> {
    await this.tokens.revokeAll(signedIn, query.person);
  }
}
