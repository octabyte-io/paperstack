import { realpath } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { runProcess } from './processes.js';
import { newWorkingFolder } from './test-create.js';

describe('runProcess', () => {
  it('runs a program in the folder and gives back its exit code and output', async () => {
    const folder = await newWorkingFolder();

    const result = await runProcess(
      process.execPath,
      ['-e', 'console.log(process.cwd()); process.exitCode = 3'],
      { folder },
    );

    expect(result).toEqual({ ran: true, exitCode: 3, output: `${await realpath(folder)}\n` });
  });

  it('says it didn’t run a program that isn’t installed', async () => {
    const folder = await newWorkingFolder();

    expect(await runProcess('no-such-program-here', [], { folder })).toEqual({ ran: false });
  });
});
