// The entry point of the worker container: the api's image started with `node dist/worker/main.js`
// (ADR 0024).
import { reportCrashes } from '../error-reports/crash-reports.js';
import { runWorker } from './run-worker.js';

const worker = await runWorker(process.env);
// A crash nobody caught is reported before the worker exits 1 (ADR 0127).
if (worker) reportCrashes(worker.errorReporter);

// Stopping lets running jobs finish first.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    if (worker === undefined) return;
    worker.close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  });
}
