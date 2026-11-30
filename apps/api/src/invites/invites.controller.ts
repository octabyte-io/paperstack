import { Body, Controller, Delete, Get, HttpStatus, Param, Post, Query, Req } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { ListQuery } from '../api-pattern/list-page.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import {
  CreatedInvite,
  CreateInviteInput,
  InviteLink,
  InvitePage,
  InviteSummary,
} from './invites.schemas.js';
import { InvitesService } from './invites.service.js';

/** What a link's address is read from: the visitor's scheme and host (trusted forwarded headers). */
interface AddressRequest {
  protocol: string;
  host: string;
}

/** Invites to the caller's organization: the owner's side. */
@Controller('v1/invites')
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Get()
  @Endpoint({
    id: 'listInvites',
    summary: 'List invites',
    area: 'Team',
    description:
      "Lists the invites, newest first, pending and expired alike, a page at a time: send the previous page's `nextCursor` as `cursor` for the next one.",
  })
  @Needs('team.view')
  @Responds(InvitePage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: ListQuery }) query: ListQuery,
  ): Promise<InvitePage> {
    return this.invites.list(signedIn.membership.organizationId, query);
  }

  @Post()
  @Endpoint({
    id: 'createInvite',
    summary: 'Invite someone',
    description:
      "Invites someone by email with the chosen role (Member when left out) and emails them the link. The invite is saved whatever the email does; `delivery` says whether it went. When it didn't, share a link from Copy invite link.",
  })
  @InternalEndpoint('Inviting people is done in the browser only.')
  @Needs('team.invite')
  @Records('invite.sent')
  @Responds(CreatedInvite, HttpStatus.CREATED)
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The email is already a user (already_on_team), a deactivated person here to reactivate instead (already_on_team_deactivated), or already invited (already_invited)',
    content: problemContent,
  })
  create(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: CreateInviteInput }) input: CreateInviteInput,
  ): Promise<CreatedInvite> {
    return this.invites.create(signedIn, input);
  }

  @Post(':id/resend')
  @Endpoint({
    id: 'resendInvite',
    summary: 'Resend an invite',
    description:
      "Emails the invite again with a new live link and a fresh 7 days, naming the caller. Only once the email went does the earlier link stop working; when it can't go, the earlier link keeps working: share one from Copy invite link instead.",
  })
  @InternalEndpoint('Inviting people is done in the browser only.')
  @Needs('team.invite')
  @Records('invite.resent')
  @Responds(InviteSummary)
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'Email is not set up, so nothing was sent (email_not_set_up)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.BAD_GATEWAY,
    description: "The mail server didn't take the email (email_send_failed)",
    content: problemContent,
  })
  resend(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<InviteSummary> {
    return this.invites.resend(signedIn, id);
  }

  @Post(':id/link')
  @Endpoint({
    id: 'makeInviteLink',
    summary: 'Make a new invite link',
    description:
      'Makes a new live link for the invite, on the address this request came in on, to share any way. The earlier link stops working. A POST because it does.',
  })
  @InternalEndpoint('Inviting people is done in the browser only.')
  @Needs('team.invite')
  @Records('invite.link_made')
  @Responds(InviteLink)
  makeLink(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Req() request: AddressRequest,
  ): Promise<InviteLink> {
    return this.invites.makeLink(signedIn, id, `${request.protocol}://${request.host}`);
  }

  @Delete(':id')
  @Endpoint({
    id: 'cancelInvite',
    summary: 'Cancel an invite',
    description: 'Cancels the invite: it leaves the list and its link stops working.',
  })
  @InternalEndpoint('Inviting people is done in the browser only.')
  @Needs('team.invite')
  @Records('invite.cancelled')
  @RespondsNoContent()
  cancel(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<void> {
    return this.invites.cancel(signedIn, id);
  }
}
