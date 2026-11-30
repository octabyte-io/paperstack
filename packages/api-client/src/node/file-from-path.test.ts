import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fileFromPath } from './index.js';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'paperstack-api-client-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('fileFromPath', () => {
  it("gives a File with the file's name, size and bytes", async () => {
    const path = join(folder, 'Invoice March.pdf');
    await writeFile(path, '%PDF-1.7 invoice');

    const file = await fileFromPath(path);

    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('Invoice March.pdf');
    expect(file.size).toBe(16);
    expect(await file.text()).toBe('%PDF-1.7 invoice');
  });

  it('reads the bytes from disk only when they are read, not when the File is made', async () => {
    const path = join(folder, 'Invoice March.pdf');
    await writeFile(path, '%PDF-1.7 invoice');
    const file = await fileFromPath(path);

    // Had the bytes been loaded when the File was made, this change would go unnoticed.
    await writeFile(path, '%PDF-1.7 changed');

    await expect(file.text()).rejects.toThrow(
      expect.objectContaining({ name: 'NotReadableError' }),
    );
  });

  it('refuses a path with no file', async () => {
    await expect(fileFromPath(join(folder, 'missing.pdf'))).rejects.toThrow(
      expect.objectContaining({ code: 'ENOENT' }),
    );
  });
});
