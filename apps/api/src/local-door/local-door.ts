import { chmod, mkdir, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import { dirname } from 'node:path';
import { type BeforeApplicationShutdown, Inject, Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { RestoreDoor } from '../restoring/restore-door.js';

/** Injection token of the local-only door's socket file path. */
export const LOCAL_DOOR_SOCKET = Symbol('LocalDoorSocket');

/**
 * The header naming who is acting (the email given with `--as`), read only on a request through
 * the door: on the web port it means nothing.
 */
export const actingHeader = 'paperstack-as';

/** Every request that arrived on the door's own listener, never on the web port. */
const throughDoor = new WeakSet<IncomingMessage>();

/**
 * Whether `request` came through the local-only door: decided by the listener it arrived on, so
 * nothing a request says (no header) can make it so.
 */
export const cameThroughDoor = (request: object): boolean =>
  throughDoor.has(request as IncomingMessage);

/**
 * The local-only door (ADR 0087): a second listener of the running api, on a socket file inside
 * its own container that only the app's user can open, where `paperstack` sends the requests
 * Settings → Plugins and the setup page send. The very same handlers answer them; the signed-in
 * guard lets only the door's fixed list through (see `DoorCallers`). The door answers the
 * restore's own two operations itself (see `RestoreDoor`).
 */
@Injectable()
export class LocalDoor implements BeforeApplicationShutdown {
  private server: Server | undefined;

  constructor(
    @Inject(LOCAL_DOOR_SOCKET) private readonly socket: string,
    private readonly adapterHost: HttpAdapterHost,
    private readonly restoreDoor: RestoreDoor,
  ) {}

  /**
   * Opens the door once the app is listening: removes a stale socket file left by an api that
   * stopped without closing it, then listens on a fresh one only the app's user may open.
   */
  async open(): Promise<void> {
    const app = this.adapterHost.httpAdapter.getInstance<RequestListener>();
    await mkdir(dirname(this.socket), { recursive: true, mode: 0o700 });
    await rm(this.socket, { force: true });
    const server = createServer((request, response) => {
      throughDoor.add(request);
      if (!this.restoreDoor.answers(request, response)) app(request, response);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.socket, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.server = server;
    await chmod(this.socket, 0o600);
  }

  /** Closes the door (removing its socket file) as the api stops. */
  async beforeApplicationShutdown(): Promise<void> {
    const { server } = this;
    if (!server) return;
    this.server = undefined;
    server.closeAllConnections();
    await new Promise<void>((resolve) =>
      server.close(() => {
        resolve();
      }),
    );
  }
}
