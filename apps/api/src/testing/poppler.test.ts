import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectPoppler } from './poppler.js';

describe('the Poppler check', () => {
  it('passes on this computer, which must have Poppler', async () => {
    await expect(expectPoppler()).resolves.toBeUndefined();
  });

  it('tells the developer to install poppler-utils when pdftoppm is missing', async () => {
    await expect(expectPoppler('/nowhere')).rejects.toThrow(/install poppler-utils/);
  });

  it('tells the developer to install poppler-utils when only pdftotext is missing', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'poppler-'));
    try {
      // A PATH holding Poppler's pdftoppm only.
      const pdftoppm = execFileSync('sh', ['-c', 'command -v pdftoppm']).toString().trim();
      await symlink(pdftoppm, join(folder, 'pdftoppm'));

      await expect(expectPoppler(folder)).rejects.toThrow(/install poppler-utils.*pdftotext/);
    } finally {
      await rm(folder, { recursive: true });
    }
  });
});
