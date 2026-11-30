import { type DynamicModule, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { SentEvents } from '../events/sent-events.js';
import { paperstackVersion } from '../version.js';
import { PluginCatalogue, type PluginPlaces, readPluginCatalogue } from './plugin-catalogue.js';

/** Logs, as the app starts, what in the plugins folder can't be used and why. */
@Injectable()
class PluginCatalogueWarnings implements OnModuleInit {
  private readonly logger = new Logger('Plugins');

  constructor(private readonly catalogue: PluginCatalogue) {}

  onModuleInit(): void {
    for (const line of this.catalogue.warnings()) this.logger.warn(line);
  }
}

/**
 * Reads the plugin places at `source` (the plugins folder and the built-in place) once, as the api or the worker starts (or takes the
 * catalogue read already), and offers the {@link PluginCatalogue} to every module. A folder that can’t be read never stops start-up: it is only logged.
 * It offers the {@link SentEvents} plugins' manifests are read against too (`sentEvents`, the
 * events this PaperStack sends unless a test passes its own).
 */
@Module({})
export class PluginCatalogueModule {
  static forRoot(
    source: PluginPlaces | PluginCatalogue,
    sentEvents = new SentEvents(),
  ): DynamicModule {
    return {
      module: PluginCatalogueModule,
      global: true,
      providers: [
        { provide: SentEvents, useValue: sentEvents },
        {
          provide: PluginCatalogue,
          useFactory: (sent: SentEvents) =>
            source instanceof PluginCatalogue
              ? source
              : readPluginCatalogue(source.mounted, paperstackVersion, source.builtIn, sent),
          inject: [SentEvents],
        },
        PluginCatalogueWarnings,
      ],
      exports: [PluginCatalogue, SentEvents],
    };
  }
}
