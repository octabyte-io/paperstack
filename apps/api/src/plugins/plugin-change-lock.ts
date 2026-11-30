import { HttpStatus } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import type { Database } from '../database/database.js';

/**
 * Runs `change` holding plugin `name`'s change lock in `organizationId`, which every change an
 * Owner or Admin makes to a plugin there shares (its lifecycle steps, and deleting its kept data):
 * while someone else holds it, `409 plugin_change_in_progress`.
 */
export async function changingPlugin<Result>(
  database: Database,
  organizationId: string,
  name: string,
  change: () => Promise<Result>,
): Promise<Result> {
  const release = await database.tryLock(`paperstack:plugins:${organizationId}:${name}`);
  if (!release) {
    throw new ProblemException(
      HttpStatus.CONFLICT,
      'plugin_change_in_progress',
      'Someone else is changing this plugin, try again.',
    );
  }
  try {
    return await change();
  } finally {
    await release();
  }
}
