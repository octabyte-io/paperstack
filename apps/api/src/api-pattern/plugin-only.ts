import { applyDecorators, HttpStatus, SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { ApiResponse } from '@nestjs/swagger';
import { ProblemException, problemContent } from './problem.js';
import type { Route } from './routes.js';

const pluginOnlyKey = 'paperstack:plugin-only';

/**
 * Marks a public endpoint as only for a plugin's own plugin token (such as handing in plugin text,
 * ADR 0116): a browser session, a person's access token and a person's call from a plugin screen
 * are all refused with `403 plugin_only`, before any scope or role is checked.
 */
export const PluginOnly = () =>
  applyDecorators(
    SetMetadata(pluginOnlyKey, true),
    ApiResponse({
      status: HttpStatus.FORBIDDEN,
      description:
        "Only for a plugin's own plugin token, never a person's call (plugin_only); a plugin without the scope (insufficient_scope)",
      content: problemContent,
    }),
  );

/** Whether only a plugin token may call a route, as `@PluginOnly()` marks it. */
export const onlyForPlugins = (reflector: Reflector, targets: Route['targets']): boolean =>
  reflector.getAllAndOverride<boolean | undefined>(pluginOnlyKey, targets) === true;

/** The refusal of a person's call to an endpoint only a plugin token may call. */
export const pluginOnly = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'plugin_only',
    'Only a plugin can do this, with its own plugin token.',
  );
