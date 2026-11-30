// Runs the fake Sentry-format receiver as a service of its own, for `pnpm smoke` (compose.smoke.yaml
// runs this file with plain Node, which reads TypeScript as it is): it listens on every address of
// its container, on port `PORT` (8080 when unset), until stopped. The built images reach it through
// `SENTRY_DSN=http://<key>@fake-sentry:8080/1`; the smoke script reads what it got at
// `/fake/received`.
import type * as Fake from './fake-sentry.js';

// Imported by its real name: plain Node finds no `.js` file beside this one.
const { startFakeSentry } = (await import(
  new URL('fake-sentry.ts', import.meta.url).href
)) as typeof Fake;

const port = Number(process.env['PORT'] ?? '8080');
const fake = await startFakeSentry({ host: '0.0.0.0', port });
console.log(`The fake Sentry receiver listens on port ${String(port)}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void fake[Symbol.asyncDispose]().then(() => process.exit(0));
  });
}
