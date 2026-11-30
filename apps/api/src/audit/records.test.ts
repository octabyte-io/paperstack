import { Controller, Delete, Get, Module, Patch, Post, Put } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AnyRole } from '../roles/actions.js';
import { Public } from '../sessions/signed-in.js';
import { startApi, type CreateApp } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { RecordingLabels, Records, RecordsNothing } from './records.js';

@Controller('v1/extras')
class ExtrasController {
  @Post()
  @AnyRole()
  @Records('tag.created', 'tag.edited')
  records(): string {
    return 'two activities';
  }

  @Delete()
  @AnyRole()
  @RecordsNothing()
  quiet(): string {
    return 'nothing';
  }

  @Get()
  @AnyRole()
  unlabelled(): string {
    return 'a read';
  }
}

@Module({ controllers: [ExtrasController] })
class ExtrasModule {}

/** Endpoints that change something, or a download, saying nothing about what they record. */
@Controller('v1/forgotten')
class ForgottenController {
  @Post()
  @AnyRole()
  create(): string {
    return 'made';
  }

  @Post('public')
  @Public()
  open(): string {
    return 'made while signed out';
  }

  @Patch(':id')
  @AnyRole()
  edit(): string {
    return 'edited';
  }

  @Put(':id')
  @AnyRole()
  replace(): string {
    return 'replaced';
  }

  @Delete(':id')
  @AnyRole()
  remove(): string {
    return 'removed';
  }

  @Get(':id/download')
  @AnyRole()
  download(): string {
    return 'the file';
  }

  @Get(':id')
  @AnyRole()
  read(): string {
    return 'a read needs no label';
  }
}

@Module({ controllers: [ForgottenController] })
class ForgottenModule {}

/** Builds the real app with the endpoints of `extras` added. */
const adding =
  (extras: typeof ExtrasModule): CreateApp =>
  (module, options) =>
    NestFactory.create<NestExpressApplication>({ module: extras, imports: [module] }, options);

describe('the endpoint labels saying what each endpoint records', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: adding(ExtrasModule),
      logger: new RecordingLogger(),
    });
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('reads the activities each label names, an empty list for "records nothing", and skips unlabelled endpoints', () => {
    const labels = api.get(RecordingLabels).byRoute();

    expect(labels.get('POST /api/v1/extras')).toEqual(['tag.created', 'tag.edited']);
    expect(labels.get('DELETE /api/v1/extras')).toEqual([]);
    expect(labels.has('GET /api/v1/extras')).toBe(false);
    expect(labels.get('PATCH /api/v1/tags/:id')).toEqual(['tag.edited']);
  });

  it('refuses to start while an endpoint that changes something, or a download, has no label, naming each one', async () => {
    const started = startApi(testApiEnv(database.getConnectionUri()), {
      createApp: adding(ForgottenModule),
      logger: new RecordingLogger(),
    });

    await expect(started).rejects.toThrow(
      'Every endpoint that changes something, and every download, needs @Records() or ' +
        '@RecordsNothing(): POST /api/v1/forgotten (ForgottenController.create), ' +
        'POST /api/v1/forgotten/public (ForgottenController.open), ' +
        'PATCH /api/v1/forgotten/:id (ForgottenController.edit), ' +
        'PUT /api/v1/forgotten/:id (ForgottenController.replace), ' +
        'DELETE /api/v1/forgotten/:id (ForgottenController.remove), ' +
        'GET /api/v1/forgotten/:id/download (ForgottenController.download)',
    );
  });
});
