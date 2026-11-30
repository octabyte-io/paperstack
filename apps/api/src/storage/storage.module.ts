import { type DynamicModule, Module } from '@nestjs/common';
import { createLocalStorage, createS3Storage, type StorageProvider } from '@paperstack/storage';
import type { Settings } from '../settings/settings.js';

/**
 * Injection token of the one {@link StorageProvider}: `@Inject(STORAGE) storage: StorageProvider`.
 * Tests swap in a fake through it (see `swapProviders` in `src/testing/`); the shipped app has no switch.
 */
export const STORAGE = Symbol('Storage');

/**
 * Thrown at boot when the storage can't be used; its message is the provider's (the folder and the
 * api's uid, or the bucket), never a secret key.
 */
export class StorageUnusableError extends Error {
  constructor(message: string, options: ErrorOptions) {
    super(message, options);
    this.name = 'StorageUnusableError';
  }
}

/** Gets the storage ready for use (see `StorageProvider.prepare`), or throws {@link StorageUnusableError}. */
export async function prepareStorage(storage: StorageProvider): Promise<void> {
  try {
    await storage.prepare();
  } catch (error) {
    throw new StorageUnusableError(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }
}

/** Makes the one storage the settings ask for: local disk or an S3 bucket (ADR 0009). */
export function createStorage(settings: Settings['storage']): StorageProvider {
  return settings.provider === 's3'
    ? createS3Storage(settings.s3)
    : createLocalStorage({ root: settings.localPath });
}

@Module({})
export class StorageModule {
  /**
   * Makes the one storage the settings ask for (local disk or an S3 bucket) available to every
   * module, so no other code needs to know which it is (ADR 0009).
   */
  static forRoot(settings: Settings['storage']): DynamicModule {
    return {
      module: StorageModule,
      global: true,
      providers: [{ provide: STORAGE, useFactory: () => createStorage(settings) }],
      exports: [STORAGE],
    };
  }
}
