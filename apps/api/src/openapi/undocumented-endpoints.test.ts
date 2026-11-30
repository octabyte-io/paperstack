import { Controller, Get, Module, Post, type Type } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { describe, expect, it } from 'vitest';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { Public } from '../sessions/signed-in.js';
import { startApi } from '../start-api.js';
import { startTestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { createOpenApiDocuments } from './openapi-document.js';

const described = { description: 'Does a thing.' } as const;

/** A module of the given controllers alone, to build a document from. */
function moduleOf(...controllers: Type[]): Type {
  @Module({ controllers })
  class TestModule {}
  return TestModule;
}

@Controller('v1/things')
class FineThings {
  @Get()
  @Endpoint({ id: 'listThings', summary: 'List things', area: 'Documents', ...described })
  list() {
    return [];
  }

  @Post('wipe')
  @InternalEndpoint('A browser-only step')
  @Endpoint({ id: 'wipeThings', summary: 'Wipe things', ...described })
  wipe() {
    return null;
  }
}

describe('building the OpenAPI document', () => {
  it('builds when every route is named, summarised and grouped', async () => {
    const { publicDocument } = await createOpenApiDocuments(moduleOf(FineThings));

    expect(publicDocument.paths['/api/v1/things']?.get?.operationId).toBe('listThings');
  });

  it('fails, naming the route, when an endpoint has no hand-written operation id', async () => {
    @Controller('v1/things')
    class Things {
      @Get(':id')
      viewThing() {
        return null;
      }
    }

    await expect(createOpenApiDocuments(moduleOf(FineThings, Things))).rejects.toThrow(
      'GET /api/v1/things/:id has no operation id',
    );
  });

  it('fails, naming the route, when an endpoint has no summary', async () => {
    @Controller('v1/things')
    class Things {
      @Get(':id')
      @Endpoint({ id: 'viewThing', summary: '', ...described })
      @InternalEndpoint('A browser-only step')
      view() {
        return null;
      }
    }

    await expect(createOpenApiDocuments(moduleOf(FineThings, Things))).rejects.toThrow(
      'GET /api/v1/things/:id has no summary',
    );
  });

  it('fails, naming the route, when a public endpoint names no area', async () => {
    @Controller('v1/things')
    class Things {
      @Get(':id')
      @Endpoint({ id: 'viewThing', summary: 'View a thing', ...described })
      view() {
        return null;
      }
    }

    await expect(createOpenApiDocuments(moduleOf(FineThings, Things))).rejects.toThrow(
      'GET /api/v1/things/:id is public but names no area',
    );
  });

  it('fails, naming the route, when a public endpoint names two areas or one off the list', async () => {
    @Controller('v1/things')
    @ApiTags('Things')
    class Things {
      @Get(':id')
      @Endpoint({ id: 'viewThing', summary: 'View a thing', area: 'Documents', ...described })
      view() {
        return null;
      }
    }
    @Controller('v1/parts')
    class Parts {
      @Get()
      @ApiTags('Parts')
      @Endpoint({ id: 'listParts', summary: 'List parts', ...described })
      list() {
        return null;
      }
    }

    const built = createOpenApiDocuments(moduleOf(FineThings, Things, Parts));

    await expect(built).rejects.toThrow(
      'GET /api/v1/things/:id is public but names Things, Documents instead of one area from the list',
    );
    await expect(built).rejects.toThrow(
      'GET /api/v1/parts is public but names Parts instead of one area from the list',
    );
  });

  it('fails, naming both routes, when two routes share an operation id', async () => {
    @Controller('v1/things')
    class Things {
      @Get(':id')
      @Endpoint({ id: 'listThings', summary: 'View a thing', area: 'Documents', ...described })
      view() {
        return null;
      }
    }

    await expect(createOpenApiDocuments(moduleOf(FineThings, Things))).rejects.toThrow(
      'operation id listThings is used by GET /api/v1/things and GET /api/v1/things/:id',
    );
  });

  it('lists every fault at once', async () => {
    @Controller('v1/things')
    class Things {
      @Get(':id')
      viewThing() {
        return null;
      }

      @Get(':id/parts')
      @Endpoint({ id: 'listThingParts', summary: 'List parts', ...described })
      parts() {
        return null;
      }
    }

    const built = createOpenApiDocuments(moduleOf(FineThings, Things));

    await expect(built).rejects.toThrow('GET /api/v1/things/:id has no operation id');
    await expect(built).rejects.toThrow('GET /api/v1/things/:id/parts is public but names no area');
  });
});

describe('starting the api', () => {
  it('starts and answers with a route the API docs would refuse, as the check is not part of boot', async () => {
    @Controller('v1/unnamed')
    class Unnamed {
      @Get()
      @Public()
      read() {
        return { read: true };
      }
    }
    @Module({ controllers: [Unnamed] })
    class WithUnnamed {}
    const database = await startTestDatabase();
    const create = swapProviders();

    const api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: (module, options) => create({ module: WithUnnamed, imports: [module] }, options),
    });
    try {
      const answer = await fetch(`${await api.getUrl()}/api/v1/unnamed`);

      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ read: true });
    } finally {
      await api.close();
      await database.stop();
    }
  });
});
