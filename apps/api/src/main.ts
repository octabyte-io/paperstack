import { reportCrashes } from './error-reports/crash-reports.js';
import { ErrorReporter } from './error-reports/error-reporter.js';
import { runApi } from './run-api.js';

const api = await runApi(process.env);
// A crash nobody caught is reported before the api exits 1 (ADR 0127).
if (api) reportCrashes(api.get(ErrorReporter));
