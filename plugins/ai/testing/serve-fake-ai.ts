// Runs the fake AI server as a service of its own, for `pnpm smoke` (compose.smoke.yaml runs this
// file with plain Node, which reads TypeScript as it is): it listens on every address of its
// container, on port `PORT` (8080 when unset), until stopped. The AI plugin on the built images
// reaches it as http://fake-ai:8080/v1; the smoke script and the browser demo set its answer and
// read what it got through its control address (`/fake/answer`, `/fake/received`).
import type * as Fake from './fake-ai-server.js';

// Imported by its real name: plain Node finds no `.js` file beside this one.
const { startFakeAiServer } = (await import(
  new URL('fake-ai-server.ts', import.meta.url).href
)) as typeof Fake;

const port = Number(process.env['PORT'] ?? '8080');
const fake = await startFakeAiServer({ host: '0.0.0.0', port });
console.log(`The fake AI server listens on port ${String(port)}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void fake[Symbol.asyncDispose]().then(() => process.exit(0));
  });
}
