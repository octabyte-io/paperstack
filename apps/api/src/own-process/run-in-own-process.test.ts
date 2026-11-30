import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LastingFailure, type OwnProcessLimits, runInOwnProcess } from './run-in-own-process.js';

/** Small readers, written to a temp folder, each showing one way a reader can behave. */
const readers = {
  // Writes its arguments, then the file it was given.
  echo: `
    const chunks = await process.stdin.toArray();
    process.stdout.write(process.argv.slice(2).join(' ') + ':' + Buffer.concat(chunks).toString());
  `,
  // Can't handle the file: says why and exits with 1.
  refuses: `
    process.stderr.write('not a file this reader understands');
    process.exitCode = 1;
  `,
  // Keeps taking memory until something stops it.
  hungry: `
    const kept = [];
    for (;;) kept.push(new Array(1_000_000).fill(Math.random()));
  `,
  // Starts a program that runs for a long time, writes that program's pid to the file named by
  // its argument, and waits.
  slow: `
    import { spawn } from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' });
    writeFileSync(process.argv[2], String(sleeper.pid));
    setInterval(() => undefined, 1000);
  `,
  // Writes output without end.
  flood: `
    const line = Buffer.alloc(1000, 'a');
    const write = () => { while (process.stdout.write(line)); process.stdout.once('drain', write); };
    write();
  `,
};

let folder: string;
const reader = (name: keyof typeof readers): string => join(folder, `${name}.mjs`);

const limits: OwnProcessLimits = {
  timeLimitMs: 30_000,
  memoryCapMb: 128,
  outputCapBytes: 1_000_000,
};

/** Whether a process still runs: it exists and is not a zombie waiting to be reaped. */
async function isRunning(pid: number): Promise<boolean> {
  try {
    const stat = await readFile(`/proc/${String(pid)}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2)[0] !== 'Z';
  } catch {
    return false;
  }
}

describe('a reader run in its own process', () => {
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'own-process-'));
    for (const [name, source] of Object.entries(readers)) {
      await writeFile(join(folder, `${name}.mjs`), source);
    }
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('gives the reader its arguments and the file, and hands back all it wrote', async () => {
    const result = await runInOwnProcess({
      script: reader('echo'),
      args: ['one', 'two'],
      file: Buffer.from('the file'),
      limits,
    });

    expect(result).toEqual({ output: Buffer.from('one two:the file'), cut: false });
  });

  it('is a lasting failure, with the reader’s reason, when the reader can’t handle the file', async () => {
    const run = runInOwnProcess({
      script: reader('refuses'),
      args: [],
      file: Buffer.alloc(0),
      limits,
    });

    await expect(run).rejects.toThrow(LastingFailure);
    await expect(run).rejects.toThrow('not a file this reader understands');
  });

  it('turns a reader needing more memory than its cap into a lasting failure, and goes on working', async () => {
    const run = runInOwnProcess({
      script: reader('hungry'),
      args: [],
      file: Buffer.alloc(0),
      limits,
    });

    await expect(run).rejects.toThrow(LastingFailure);
    await expect(run).rejects.toThrow('more than its 128 MB of memory');

    const next = await runInOwnProcess({
      script: reader('echo'),
      args: [],
      file: Buffer.from('still here'),
      limits,
    });
    expect(next.output.toString()).toBe(':still here');
  });

  it('stops a reader, and the programs it runs, at the time limit: a lasting failure', async () => {
    const pidFile = join(folder, 'sleeper.pid');
    const run = runInOwnProcess({
      script: reader('slow'),
      args: [pidFile],
      file: Buffer.alloc(0),
      limits: { ...limits, timeLimitMs: 1500 },
    });

    await expect(run).rejects.toThrow(LastingFailure);
    await expect(run).rejects.toThrow('took longer than 1.5 seconds');
    const sleeper = Number(await readFile(pidFile, 'utf8'));
    await expect.poll(() => isRunning(sleeper)).toBe(false);
  });

  it('stops a reader at the output cap and hands back what it wrote so far, marked as cut', async () => {
    const result = await runInOwnProcess({
      script: reader('flood'),
      args: [],
      file: Buffer.alloc(0),
      limits: { ...limits, outputCapBytes: 2500 },
    });

    expect(result).toEqual({ output: Buffer.alloc(2500, 'a'), cut: true });
  });
});
