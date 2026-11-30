import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RouteList } from '../api-pattern/routes.js';
import { isPublicKey } from '../sessions/signed-in.js';
import { anyRoleKey, needsKey } from './actions.js';

/**
 * Keeps every signed-in endpoint locked to a role (see the ADR on our own role guard): when the
 * api starts, it walks every route and refuses to start, naming each one, if a route not marked
 * `@Public()` has neither `@Needs()` nor `@AnyRole()`, or has both.
 */
@Injectable()
export class EndpointLabelCheck implements OnApplicationBootstrap {
  constructor(
    private readonly routes: RouteList,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    const { reflector } = this;
    const problems = this.routes.all().flatMap(({ route, targets, name }) => {
      if (reflector.getAllAndOverride<boolean | undefined>(isPublicKey, targets)) return [];
      const needs = reflector.getAllAndOverride<unknown>(needsKey, targets) !== undefined;
      const anyRole = reflector.getAllAndOverride<unknown>(anyRoleKey, targets) === true;
      if (needs !== anyRole) return [];
      return [`${route} (${name}) has ${needs ? 'both' : 'neither'}`];
    });
    if (problems.length > 0) {
      throw new Error(
        `Every signed-in endpoint needs exactly one of @Needs() or @AnyRole(): ${problems.join(', ')}`,
      );
    }
  }
}
