import { type DynamicModule, Module } from '@nestjs/common';
import { Database } from './database.js';

@Module({})
export class DatabaseModule {
  /** Makes one shared {@link Database} for the given URL available to every module. */
  static forRoot(databaseUrl: string): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [{ provide: Database, useFactory: () => new Database(databaseUrl) }],
      exports: [Database],
    };
  }
}
