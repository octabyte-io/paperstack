import { Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordsNothing } from '../audit/records.js';
import { Public } from '../sessions/signed-in.js';
import { startApi, type CreateApp } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { AnyRole, Needs } from './actions.js';

@Controller('v1/extras')
class ExtrasController {
  @Get()
  forgotten(): string {
    return 'open to every role';
  }

  @Post()
  @AnyRole()
  @Needs('team.invite')
  // Says what it records, so only its role labels are wrong.
  @RecordsNothing()
  confused(): string {
    return 'which one?';
  }

  @Get('labelled')
  @Needs('documents.view')
  labelled(): string {
    return 'fine';
  }

  @Get('public')
  @Public()
  open(): string {
    return 'fine';
  }
}

@Module({ controllers: [ExtrasController] })
class ExtrasModule {}

/** Builds the real app with the extra endpoints above added. */
const withExtras: CreateApp = (module, options) =>
  NestFactory.create<NestExpressApplication>({ module: ExtrasModule, imports: [module] }, options);

describe('the start-up check on endpoint labels', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await startTestDatabase();
  });

  afterAll(async () => {
    await database.stop();
  });

  it('refuses to start while a signed-in endpoint has neither label or both, naming each one', async () => {
    const started = startApi(testApiEnv(database.getConnectionUri()), {
      createApp: withExtras,
      logger: new RecordingLogger(),
    });

    await expect(started).rejects.toThrow(
      'Every signed-in endpoint needs exactly one of @Needs() or @AnyRole(): ' +
        'GET /api/v1/extras (ExtrasController.forgotten) has neither, ' +
        'POST /api/v1/extras (ExtrasController.confused) has both',
    );
  });
});
