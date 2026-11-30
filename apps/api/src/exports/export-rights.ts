import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { and, eq, inArray } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { Database, type Queryable, type Transaction } from '../database/database.js';
import { documentExports, memberships } from '../database/schema/index.js';
import { roleHolds } from '../roles/actions.js';
import { membershipIsActive } from '../sessions/active-membership.js';
import { exportStorageKey } from '../storage/storage-keys.js';
import { STORAGE } from '../storage/storage.module.js';
import { lockStarts } from './export-limits.js';

// A person who loses their rights loses their exports (ADR 0142): deactivating someone takes every
// export of theirs, an Owner or Admin losing that role their whole-organization ones, and every
// start and download checks the starter's rights afresh.

/** Which of a person's exports they lose: all of them, or only their whole-organization ones. */
export type LostExports = 'every' | 'organization';

/** Exports taken from a person in a transaction, whose ZIPs are deleted once it is committed. */
export interface WithdrawnExports {
  readonly exports: readonly { id: string; organizationId: string; wasReady: boolean }[];
}

/** No export taken: what a change that takes no rights clears up. */
export const nothingWithdrawn: WithdrawnExports = { exports: [] };

/**
 * Whether membership `membershipId` may hold an export of `scope` right now, as the database has
 * it: it is active, and holds `organization.export` for a whole-organization one.
 */
export async function mayHoldExport(
  db: Queryable,
  membershipId: string,
  scope: (typeof documentExports.$inferSelect)['scope'],
): Promise<boolean> {
  const [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.id, membershipId), membershipIsActive));
  if (!membership) return false;
  return scope !== 'organization' || roleHolds(membership.role, 'organization.export');
}

/** Takes exports from people who lose the rights to them. */
@Injectable()
export class ExportWithdrawal {
  private readonly logger = new Logger('Exports');

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(STORAGE) private readonly storage: StorageProvider,
  ) {}

  /**
   * In `tx`, the change that takes the rights: cancels membership `membershipId`'s `which`
   * exports that are waiting, running or ready, so none can be downloaded any more and a running
   * one stops after the document it is writing. Holds the person's start lock, so a start at the
   * same moment either is cancelled here or sees the rights gone. Pass the answer to
   * {@link clearUp} once `tx` is committed.
   */
  async withdraw(
    tx: Transaction,
    membershipId: string,
    which: LostExports,
  ): Promise<WithdrawnExports> {
    await lockStarts(tx, membershipId);
    const taken = await tx
      .update(documentExports)
      .set({ state: 'cancelled', finishedAt: this.clock.now() })
      .where(
        and(
          eq(documentExports.membershipId, membershipId),
          inArray(documentExports.state, ['waiting', 'running', 'ready']),
          which === 'organization' ? eq(documentExports.scope, 'organization') : undefined,
        ),
      )
      .returning({
        id: documentExports.id,
        organizationId: documentExports.organizationId,
        readyAt: documentExports.readyAt,
      });
    return {
      exports: taken.map(({ id, organizationId, readyAt }) => ({
        id,
        organizationId,
        wasReady: readyAt !== null,
      })),
    };
  }

  /**
   * Deletes the ZIPs of exports {@link withdraw} took, then the exports that were ready, as
   * deleting a ready export does; a cancelled one stays listed as cancelled. A ZIP that can't be
   * deleted now is only logged: its export stays cancelled, and the clean-up sweep deletes it
   * with its row after 30 days.
   */
  async clearUp({ exports }: WithdrawnExports): Promise<void> {
    for (const { id, organizationId, wasReady } of exports) {
      try {
        await this.storage.delete(exportStorageKey(organizationId, id));
      } catch (error) {
        this.logger.error(`Could not delete the ZIP of withdrawn export ${id}: ${String(error)}`);
        continue;
      }
      if (wasReady) {
        await this.database.db
          .delete(documentExports)
          .where(and(eq(documentExports.id, id), eq(documentExports.state, 'cancelled')));
      }
    }
  }
}
