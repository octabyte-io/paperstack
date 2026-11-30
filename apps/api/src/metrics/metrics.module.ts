import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import type { ApiImageApp } from '@paperstack/error-reports';
import type { MetricsSettings } from '../settings/settings.js';
import { paperstackVersion } from '../version.js';
import { HttpMetrics } from './http-metrics.js';
import { METRICS_SETTINGS, MetricsListener } from './metrics-listener.js';
import { Metrics } from './metrics.js';
import { WorkMetrics } from './work-metrics.js';

/**
 * One app's metrics (ADR 0144): its registry, which any module can add a `paperstack_` metric to,
 * the listener serving it on `METRICS_PORT` (off while `settings` is undefined), in the api the
 * request metrics, and in the worker its work metrics.
 */
@Module({})
export class MetricsModule {
  static forRoot(app: ApiImageApp, settings: MetricsSettings | undefined): DynamicModule {
    const providers: Provider[] = [
      { provide: Metrics, useValue: new Metrics(app, paperstackVersion) },
      { provide: METRICS_SETTINGS, useValue: settings },
      MetricsListener,
      ...(app === 'api' ? [HttpMetrics] : [WorkMetrics]),
    ];
    return {
      module: MetricsModule,
      global: true,
      providers,
      exports: providers,
    };
  }
}
