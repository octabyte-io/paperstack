import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import type { ApiImageApp, ErrorReportSettings } from '@paperstack/error-reports';
import { ERROR_REPORT_APP, ERROR_REPORT_SETTINGS, ErrorReporter } from './error-reporter.js';

/**
 * One app's error reporter (ADR 0127), which any module can report an unexpected error through:
 * off while `settings` is undefined (`SENTRY_DSN` unset).
 */
@Module({})
export class ErrorReportsModule {
  static forRoot(app: ApiImageApp, settings: ErrorReportSettings | undefined): DynamicModule {
    const providers: Provider[] = [
      { provide: ERROR_REPORT_APP, useValue: app },
      { provide: ERROR_REPORT_SETTINGS, useValue: settings },
      ErrorReporter,
    ];
    return { module: ErrorReportsModule, global: true, providers, exports: [ErrorReporter] };
  }
}
