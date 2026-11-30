import type { OnModuleDestroy } from '@nestjs/common';
import { Database, type Queryable } from '../database/database.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';

/**
 * The api's Sight, except that the Admins whose membership ids are in `asMembers` get the sight a
 * Member would: their saved levels count, lowered as for a Member. Only a test can put an Admin
 * below Delete like this, which walking a folder delete (Owner and Admins only) needs. Swap it in
 * for `SightService`; it reads through a connection pool of its own.
 */
export class AdminsAsMembers extends SightService implements OnModuleDestroy {
  /** The membership ids of the Admins to treat as Members. */
  readonly asMembers = new Set<string>();
  private readonly own: Database;

  constructor(databaseUrl: string) {
    const own = new Database(databaseUrl);
    super(own);
    this.own = own;
  }

  override of(signedIn: SignedInContext, db?: Queryable): Promise<Sight> {
    const { membership } = signedIn;
    if (!this.asMembers.has(membership.id)) return super.of(signedIn, db);
    return super.of({ ...signedIn, membership: { ...membership, role: 'member' } }, db);
  }

  async onModuleDestroy(): Promise<void> {
    await this.own.onModuleDestroy();
  }
}
