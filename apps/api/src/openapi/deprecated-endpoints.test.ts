import { Controller, Get, Module } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { Endpoint } from '../api-pattern/endpoint.js';
import { createOpenApiDocuments } from './openapi-document.js';

// No endpoint is deprecated today: this one is made by hand.
@Controller('v1/things')
class Things {
  @Get()
  @Endpoint({
    id: 'listThings',
    summary: 'List things',
    description: 'Lists every thing.',
    area: 'Documents',
    deprecated: { use: '`listItems` (`GET /api/v1/items`)', since: '1.3' },
  })
  list() {
    return [];
  }

  @Get('fresh')
  @Endpoint({
    id: 'listFreshThings',
    summary: 'List fresh things',
    description: 'Lists the fresh things.',
    area: 'Documents',
  })
  fresh() {
    return [];
  }
}

@Module({ controllers: [Things] })
class ThingsModule {}

describe('a deprecated endpoint', () => {
  it('is marked deprecated in the public OpenAPI file, its replacement and release first in its description', async () => {
    const { publicDocument } = await createOpenApiDocuments(ThingsModule);
    const operation = publicDocument.paths['/api/v1/things']?.get;

    expect(operation?.deprecated).toBe(true);
    // The api client's generator reads it to mark the method `@deprecated`.
    expect(operation).toHaveProperty('x-deprecated', {
      use: '`listItems` (`GET /api/v1/items`)',
      since: '1.3',
    });
    expect(operation?.description?.split('\n\n').slice(0, 2)).toEqual([
      '**Deprecated since PaperStack 1.3:** use `listItems` (`GET /api/v1/items`) instead. It works until PaperStack 2.0.',
      'Lists every thing.',
    ]);
  });

  it('leaves every other endpoint unmarked', async () => {
    const { publicDocument } = await createOpenApiDocuments(ThingsModule);
    const operation = publicDocument.paths['/api/v1/things/fresh']?.get;

    expect(operation).not.toHaveProperty('deprecated');
    expect(operation).not.toHaveProperty('x-deprecated');
    expect(operation?.description).not.toContain('Deprecated');
  });
});
