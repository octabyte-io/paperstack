import { Controller, Get, Module } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { Endpoint } from '../api-pattern/endpoint.js';
import { createOpenApiDocuments } from './openapi-document.js';

@Controller('v1/trials')
class Trials {
  @Get()
  @Endpoint({
    id: 'listTrials',
    summary: 'List trials',
    description: 'Lists the trials.',
    area: 'Documents',
    experimental: true,
  })
  list() {
    return [];
  }

  @Get('kept')
  @Endpoint({
    id: 'listKeptTrials',
    summary: 'List kept trials',
    description: 'Lists the kept trials.',
    area: 'Documents',
  })
  kept() {
    return [];
  }
}

@Module({ controllers: [Trials] })
class TrialsModule {}

describe('an experimental endpoint', () => {
  it('is marked x-experimental in the public file, with an "Experimental" badge in the API docs', async () => {
    const { publicDocument } = await createOpenApiDocuments(TrialsModule);
    const experimental = publicDocument.paths['/api/v1/trials']?.get as unknown as Record<
      string,
      unknown
    >;

    expect(experimental['x-experimental']).toBe(true);
    expect(experimental['x-badges']).toEqual([{ name: 'Experimental', position: 'before' }]);
    expect(experimental.description).toContain(
      'Experimental: it may change or go away in a minor PaperStack release.',
    );
  });

  it('leaves every other endpoint unmarked', async () => {
    const { publicDocument } = await createOpenApiDocuments(TrialsModule);
    const kept = publicDocument.paths['/api/v1/trials/kept']?.get as unknown as Record<
      string,
      unknown
    >;

    expect(kept['x-experimental']).toBeUndefined();
    expect(kept['x-badges']).toBeUndefined();
    expect(kept.description).toBe('Lists the kept trials.');
  });
});
