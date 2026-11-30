import type { IncomingMessage, ServerResponse } from 'node:http';
import { Injectable } from '@nestjs/common';
import type { Counter, Histogram } from 'prom-client';
import { pathOf, stopwatch } from '@paperstack/error-reports';
import { probePaths } from '../logging/request-id.js';
import { Metrics } from './metrics.js';

/** The methods counted by name; any other is counted as `other`, so a caller can't add labels. */
const countedMethods: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
]);

/**
 * The route pattern Express matched for the request (`/api/v1/documents/:id`), if any. Express
 * leaves the last route it entered on the request: a controller's always starts with `/`, while
 * Nest's middleware for every path (`*path`) is entered by requests no controller matches.
 */
export function routeOf(request: IncomingMessage): string | undefined {
  const route = (request as { route?: { path?: unknown } }).route;
  return typeof route?.path === 'string' && route.path.startsWith('/') ? route.path : undefined;
}

/** Request duration buckets, in seconds: ten, from 10 ms to 10 s. */
const durationBuckets = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/**
 * The api's request metrics (ADR 0144): `paperstack_http_requests_total{method, route, status}`
 * and `paperstack_http_request_duration_seconds{method, route}`. `route` is the route pattern
 * that answered, never the real path, or `unmatched` when none did.
 */
@Injectable()
export class HttpMetrics {
  private readonly requests: Counter<'method' | 'route' | 'status'>;
  private readonly durations: Histogram<'method' | 'route'>;

  constructor(metrics: Metrics) {
    this.requests = metrics.counter({
      name: 'paperstack_http_requests_total',
      help: 'Requests the api answered, by method, route pattern and status.',
      labelNames: ['method', 'route', 'status'],
    });
    this.durations = metrics.histogram({
      name: 'paperstack_http_request_duration_seconds',
      help: 'How long the api took to answer, by method and route pattern.',
      labelNames: ['method', 'route'],
      buckets: durationBuckets,
    });
  }

  /** Counts one request that ended after `durationMs`: `route` is the pattern that matched, if any. */
  requestEnded(
    method: string,
    route: string | undefined,
    status: number,
    durationMs: number,
  ): void {
    const labels = {
      method: countedMethods.has(method) ? method : 'other',
      route: route ?? 'unmatched',
    };
    this.requests.inc({ ...labels, status: String(status) });
    this.durations.observe(labels, durationMs / 1000);
  }

  /**
   * The middleware counting each request when it ends, by the route that matched; health and
   * readiness are not counted.
   */
  readonly middleware = (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ): void => {
    const took = stopwatch();
    if (!probePaths.has(pathOf(request.url))) {
      response.once('close', () => {
        this.requestEnded(request.method ?? '', routeOf(request), response.statusCode, took());
      });
    }
    next();
  };
}
