#!/usr/bin/env node
// The entry point of `create-paperstack-plugin` (see `create-plugin.ts`). Questions go to standard
// error, like every other line that isn't a result.
import { createInterface } from 'node:readline/promises';
import { createPlugin } from './create-plugin.js';
import { runProcess } from './processes.js';

/** Asks `question` on standard error and answers the line typed. */
async function ask(question: string): Promise<string> {
  const reader = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await reader.question(question);
  } finally {
    reader.close();
  }
}

process.exitCode = await createPlugin(
  process.argv.slice(2),
  {
    variables: process.env,
    nodeVersion: process.versions.node,
    workingFolder: process.cwd(),
    run: runProcess,
  },
  { attached: process.stdin.isTTY && process.stdout.isTTY, ask },
  {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
);
