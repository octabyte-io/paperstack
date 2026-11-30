import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module.js';
import { SightModule } from '../sight/sight.module.js';
import { PostgresSearch } from './postgres-search.js';
import { SearchController } from './search.controller.js';
import { SEARCH } from './search-provider.js';
import { SearchService } from './search.service.js';
import { SearchWordsService } from './search-words.service.js';

/** Search: finding documents by the words someone types, through the one search provider. */
@Module({
  imports: [DocumentsModule, SightModule],
  controllers: [SearchController],
  providers: [SearchService, SearchWordsService, { provide: SEARCH, useClass: PostgresSearch }],
})
export class SearchModule {}
