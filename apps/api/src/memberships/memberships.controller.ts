import { Body, Controller, Get, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { ListQuery } from '../api-pattern/list-page.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import {
  ChangeRoleInput,
  MembershipPage,
  MembershipSummary,
  RoleChange,
} from './memberships.schemas.js';
import { MembershipsService } from './memberships.service.js';

/** The people on the caller's organization's team. */
@Controller('v1/memberships')
export class MembershipsController {
  constructor(private readonly memberships: MembershipsService) {}

  @Get()
  @Endpoint({
    id: 'listMemberships',
    summary: 'List memberships',
    area: 'Team',
    description:
      "Lists the people on the team, oldest joined first, a page at a time: send the previous page's `nextCursor` as `cursor` for the next one.",
  })
  @Needs('team.view')
  @Responds(MembershipPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: ListQuery }) query: ListQuery,
  ): Promise<MembershipPage> {
    return this.memberships.list(signedIn.membership.organizationId, query);
  }

  @Patch(':id')
  @Endpoint({
    id: 'changeMembershipRole',
    summary: "Change someone's role",
    description:
      "Changes a membership's role to Admin, Member or Viewer; picking the role they already have is fine too. Applies on their next request, with no sign-out; an Owner or Admin made Member or Viewer loses their whole-organization exports (cancelled, the ready ones deleted). The Owner's role and the caller's own can't be changed.",
  })
  @InternalEndpoint("Changing someone's role is done in the browser only.")
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'The membership is the owner (owner_protected) or the caller (own_role)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such membership in the caller's organization, or a malformed id (membership_not_found)",
    content: problemContent,
  })
  @Needs('team.changeRole')
  @Records('membership.role_changed')
  @Responds(RoleChange)
  changeRole(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Body({ schema: ChangeRoleInput }) input: ChangeRoleInput,
  ): Promise<RoleChange> {
    return this.memberships.changeRole(signedIn, id, input);
  }

  @Post(':id/deactivate')
  @Endpoint({
    id: 'deactivateMembership',
    summary: 'Deactivate a membership',
    description:
      "Deactivates a membership: ends all of that person's sessions at once, revokes all their working access tokens there for good, cancels their exports and deletes their ready ones, and keeps them from signing in, while their documents and the invites they sent stay. Answers their team-list row; deactivating them again keeps the first `deactivatedAt`. The Owner and the caller can't be deactivated.",
  })
  @InternalEndpoint('Deactivating someone is done in the browser only.')
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'The membership is the owner (owner_protected) or the caller (own_membership)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such membership in the caller's organization, or a malformed id (membership_not_found)",
    content: problemContent,
  })
  @Needs('team.deactivate')
  @Records('membership.deactivated')
  @Responds(MembershipSummary)
  deactivate(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema, as with changeRole: a malformed id answers 404 like an unknown one.
    @Param('id') id: string,
  ): Promise<MembershipSummary> {
    return this.memberships.deactivate(signedIn, id);
  }

  @Post(':id/reactivate')
  @Endpoint({
    id: 'reactivateMembership',
    summary: 'Reactivate a membership',
    description:
      'Reactivates a membership: they sign in afresh with the same password and get the same role; their old sessions and revoked access tokens stay ended. Answers their team-list row. Reactivating someone already active (the Owner, the caller, or a repeat) changes nothing.',
  })
  @InternalEndpoint('Reactivating someone is done in the browser only.')
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such membership in the caller's organization, or a malformed id (membership_not_found)",
    content: problemContent,
  })
  @Needs('team.deactivate')
  @Records('membership.reactivated')
  @Responds(MembershipSummary)
  reactivate(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema, as with changeRole: a malformed id answers 404 like an unknown one.
    @Param('id') id: string,
  ): Promise<MembershipSummary> {
    return this.memberships.reactivate(signedIn, id);
  }
}
