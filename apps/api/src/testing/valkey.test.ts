import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { valkeyImage } from './valkey.js';

describe('the test Valkey', () => {
  it.each(['compose.yaml', 'compose.dev.yaml'])(
    'runs the same pinned Valkey image as %s',
    async (file) => {
      const compose = await readFile(new URL(`../../../../${file}`, import.meta.url), 'utf8');

      expect(compose).toMatch(
        new RegExp(`^\\s+image: ${valkeyImage.replaceAll('.', '\\.')}$`, 'm'),
      );
    },
  );
});
