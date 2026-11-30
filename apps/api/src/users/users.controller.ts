import { Controller, Get, Query } from '@nestjs/common';
import { Endpoint } from '../api-pattern/endpoint.js';
import { Responds } from '../api-pattern/responds.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { UserListQuery, UserPage } from './users.schemas.js';
import { UsersService } from './users.service.js';

/** The users of the caller's organization, as every role may see them. */
@Controller('v1/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Endpoint({
    id: 'listUsers',
    summary: 'List users',
    area: 'Team',
    description:
      "Lists the users with an active membership in the organization, by id, name and `deactivated` only, A to Z by name ignoring case (ties by `id`), a page at a time: send the previous page's `nextCursor` as `cursor` for the next one. With `q`, only users whose name contains it, ignoring case. With `deactivated=include`, users whose membership is deactivated are listed too, with `deactivated: true`. People with only an invite are never listed.",
  })
  @Needs('documents.view')
  @Responds(UserPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: UserListQuery }) query: UserListQuery,
  ): Promise<UserPage> {
    return this.users.list(signedIn.membership.organizationId, query);
  }
}
