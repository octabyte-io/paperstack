import { createHash, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { pathOf, stopwatch } from '@paperstack/error-reports';
import { logProbeEnding } from '../logging/request-id.js';
import type { MetricsSettings } from '../settings/settings.js';
import { Metrics } from './metrics.js';

/** The metrics settings: where to listen and the token to ask for, or undefined while off. */
export const METRICS_SETTINGS = Symbol('METRICS_SETTINGS');

/** The one address the listener answers. */
const metricsPath = '/metrics';

const sha256 = (text: string) => createHash('sha256').update(text).digest();

/**
 * The tiny HTTP listener serving the app's metrics at `/metrics` on `METRICS_PORT` (ADR 0144),
 * apart from the api's own port and the worker's health address. With `METRICS_TOKEN` a scrape must
 * send `Authorization: Bearer <token>`, else 401; sessions and access tokens are never looked at.
 * Each scrape is logged at `debug` only (a failed one is an error).
 */
@Injectable()
export class MetricsListener implements OnApplicationShutdown {
  private readonly logger = new Logger('Metrics');
  private server: Server | undefined;

  constructor(
    @Inject(METRICS_SETTINGS) private readonly settings: MetricsSettings | undefined,
    private readonly metrics: Metrics,
  ) {}

  /** Starts listening when metrics are on, and says so in one line; does nothing while off. */
  async open(): Promise<void> {
    if (this.settings === undefined) return;
    const server = createServer((request, response) => void this.answer(request, response));
    server.listen(this.settings.port);
    await once(server, 'listening');
    this.server = server;
    const { port } = server.address() as AddressInfo;
    const token = this.settings.token === undefined ? 'no token required' : 'a token is required';
    this.logger.log(`Metrics on: port ${String(port)}, ${token}`);
  }

  /** The port metrics are served on (the one taken, once open), or nothing while off. */
  port(): number | undefined {
    if (this.server === undefined) return this.settings?.port;
    return (this.server.address() as AddressInfo).port;
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.server === undefined) return;
    this.server.closeAllConnections();
    this.server.close();
    await once(this.server, 'close');
    this.server = undefined;
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const took = stopwatch();
    const method = request.method ?? '';
    const path = pathOf(request.url);
    const status = await this.send(method, path, request, response);
    logProbeEnding({
      method,
      path,
      status,
      durationMs: took(),
    });
  }

  /** Answers one request and returns its status. */
  private async send(
    method: string,
    path: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<number> {
    if (path !== metricsPath || (method !== 'GET' && method !== 'HEAD')) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found.');
      return 404;
    }
    if (!this.allowed(request)) {
      response
        .writeHead(401, {
          'content-type': 'text/plain; charset=utf-8',
          'www-authenticate': 'Bearer',
        })
        .end('A metrics token is required.');
      return 401;
    }
    try {
      const body = await this.metrics.registry.metrics();
      response.writeHead(200, { 'content-type': this.metrics.registry.contentType }).end(body);
      return 200;
    } catch (error) {
      this.logger.error('Reading the metrics failed', (error as Error).stack);
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end('Failed.');
      return 500;
    }
  }

  /** Whether the request may read the metrics: always without a token, else only with it. */
  private allowed(request: IncomingMessage): boolean {
    const token = this.settings?.token;
    if (token === undefined) return true;
    const sent = request.headers.authorization ?? '';
    return timingSafeEqual(sha256(sent), sha256(`Bearer ${token}`));
  }
}
