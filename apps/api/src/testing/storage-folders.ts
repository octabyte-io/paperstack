import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inject } from 'vitest';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    storageFolders: string;
  }
}

/**
 * Vitest global setup: one temp folder per test run holding every test api's storage folder,
 * removed when the run ends.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const folder = await mkdtemp(join(tmpdir(), 'paperstack-api-tests-'));
  project.provide('storageFolders', folder);
  return () => rm(folder, { recursive: true, force: true });
}

/** A fresh storage folder path for one test api (not made yet: the api makes it at boot). */
export function testStorageFolder(): string {
  return join(inject('storageFolders'), randomUUID());
}
