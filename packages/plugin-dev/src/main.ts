#!/usr/bin/env node
// The entry point of `paperstack` in a plugin project (see `paperstack.ts`).
import { runPaperstackCommand } from './paperstack.js';

// Ctrl+C (or a stop from outside) ends `paperstack dev`, which then stops its containers.
const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stop.abort();
  });
}

process.exitCode = await runPaperstackCommand(
  process.argv.slice(2),
  process.env,
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  { stop: stop.signal },
);
