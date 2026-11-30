import { Module } from '@nestjs/common';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { RouteList } from '../api-pattern/routes.js';
import { AccessTokensModule } from '../access-tokens/access-tokens.module.js';
import { DoorCallers } from '../local-door/door-callers.js';
import { BrakeModule } from '../brake/brake.module.js';
import { PluginTokensModule } from '../plugins/plugin-tokens.module.js';
import { EndpointLabelCheck } from '../roles/endpoint-labels.js';
import { SessionCookie } from './session-cookie.js';
import { SessionController } from './session.controller.js';
import { SessionSweep } from './session-sweep.js';
import { SessionsService } from './sessions.service.js';
import { SignedInGuard } from './signed-in.guard.js';

/**
 * Sessions, the guard that locks every endpoint not marked `@Public()` to callers with a session, an
 * access token or a plugin token, and to the roles and scopes allowed, and the start-up check that every such
 * endpoint names what it needs.
 */
@Module({
  imports: [AccessTokensModule, BrakeModule, DiscoveryModule, PluginTokensModule],
  controllers: [SessionController],
  providers: [
    SessionsService,
    SessionCookie,
    SessionSweep,
    EndpointLabelCheck,
    RouteList,
    DoorCallers,
    { provide: APP_GUARD, useClass: SignedInGuard },
  ],
  exports: [SessionsService, SessionCookie],
})
export class SessionsModule {}
