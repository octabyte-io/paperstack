import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { BeingRestoredMiddleware } from './being-restored.middleware.js';
import { RestoreDoor } from './restore-door.js';
import { ApiRestart, PROCESS_EXIT, type ProcessExit } from './restart.js';
import { RestoringMode } from './restoring-mode.js';

const exitProcess: ProcessExit = (code) => process.exit(code);

/**
 * Holding the api off while `paperstack restore` works, and restarting it on purpose at the end
 * (ADR 0147, ADR 0151), both asked through the local-only door (see `RestoreDoor`).
 */
@Module({
  providers: [
    RestoringMode,
    ApiRestart,
    RestoreDoor,
    { provide: PROCESS_EXIT, useValue: exitProcess },
  ],
  exports: [RestoreDoor],
})
export class RestoringModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(BeingRestoredMiddleware).forRoutes('*path');
  }
}
