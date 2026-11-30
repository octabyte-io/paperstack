import { HttpStatus } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';

/** Storage is out of space: `507 storage_full`. */
export const storageFull = () =>
  new ProblemException(
    HttpStatus.INSUFFICIENT_STORAGE,
    'storage_full',
    'The server is out of storage space. Nothing was saved.',
  );

/** Whether `error` is storage running out of space while writing a file (`ENOSPC`). */
export const isOutOfSpace = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC';
