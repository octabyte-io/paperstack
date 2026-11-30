import { Injectable, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { ApplicationConfig, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';

/** A route's path, or the paths it answers on, as written in its decorators. */
type Paths = string | string[] | undefined;

/** A handler or a controller, as Nest's reflector reads labels off it. */
type Target = Parameters<Reflector['get']>[1];

const firstPath = (paths: Paths) => (Array.isArray(paths) ? paths[0] : paths) ?? '';

/** One endpoint of the running api, for start-up checks on what its decorators say. */
export interface Route {
  /** As the router answers it: `PATCH /api/v1/tags/:id`. */
  route: string;
  /** Where its labels are read from: the handler first, then its controller. */
  targets: [handler: Target, controller: Target];
  /** `TagsController.update`, to name it in an error. */
  name: string;
}

/**
 * Every endpoint of every controller, as Nest knows them once the app is built. A module that
 * provides it imports Nest's `DiscoveryModule`.
 */
@Injectable()
export class RouteList {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
    private readonly config: ApplicationConfig,
  ) {}

  all(): Route[] {
    const { reflector } = this;
    return this.discovery.getControllers().flatMap(({ metatype, instance }) => {
      if (typeof metatype !== 'function' || !instance) return [];
      const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;
      return this.scanner.getAllMethodNames(prototype).flatMap((name) => {
        const handler = prototype[name];
        if (typeof handler !== 'function') return [];
        const route = reflector.get<Paths>(PATH_METADATA, handler);
        if (route === undefined) return [];
        const method = RequestMethod[reflector.get<RequestMethod>(METHOD_METADATA, handler)];
        const controllerPath = firstPath(reflector.get<Paths>(PATH_METADATA, metatype));
        const prefix = this.config.getGlobalPrefix();
        const path = `/${[prefix, controllerPath, firstPath(route)].join('/')}`
          .replace(/\/+/g, '/')
          .replace(/(.)\/$/, '$1');
        const targets: Route['targets'] = [handler, metatype];
        return [{ route: `${method} ${path}`, targets, name: `${metatype.name}.${name}` }];
      });
    });
  }
}
