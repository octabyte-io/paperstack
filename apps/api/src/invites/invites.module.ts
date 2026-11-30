import { Module } from '@nestjs/common';
import { BrakeModule } from '../brake/brake.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { InviteAcceptController } from './invite-accept.controller.js';
import { InviteAcceptService } from './invite-accept.service.js';
import { InvitesController } from './invites.controller.js';
import { InvitesService } from './invites.service.js';

/** Invites: asking someone to join the team, and joining with the link. */
@Module({
  imports: [BrakeModule, SessionsModule],
  controllers: [InvitesController, InviteAcceptController],
  providers: [InvitesService, InviteAcceptService],
})
export class InvitesModule {}
