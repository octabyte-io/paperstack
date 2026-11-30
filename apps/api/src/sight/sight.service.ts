import { Injectable } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import { Database, type Queryable } from '../database/database.js';
import {
  type DefaultLevel,
  type FolderLevel,
  folderPeople,
  folders,
} from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { defaultLevelOf } from './default-level.js';
import { hiddenFolders, type SightPerson, seesEverything } from './hidden-folders.js';
import { levelsOf } from './levels.js';
import { Sight } from './sight.js';

/** One folder of the organization's flat folder list, as Sight reads it. */
interface FolderRow {
  id: string;
  parentId: string | null;
  limited: boolean;
}

/**
 * The sight of `person` (a Member or Viewer) over the organization's `folders`, `levelIn` giving
 * the level each folder names them with, if any.
 */
function sightOf(
  person: SightPerson,
  rows: readonly FolderRow[],
  levelIn: (folderId: string) => FolderLevel | undefined,
  defaultLevel: DefaultLevel,
): Sight {
  const { membershipId } = person;
  const flat = rows.map(({ id, parentId, limited }) => {
    const level = levelIn(id);
    return {
      id,
      parentId,
      limited,
      people: level === undefined ? [] : [membershipId],
      levels: new Map<string, FolderLevel>(level === undefined ? [] : [[membershipId, level]]),
    };
  });
  return Sight.hiding(
    membershipId,
    hiddenFolders(flat, person),
    levelsOf(flat, person, defaultLevel),
  );
}

/** The organization's flat folder list. */
const folderRows = (db: Queryable, organizationId: string) =>
  db
    .select({ id: folders.id, parentId: folders.parentId, limited: folders.limited })
    .from(folders)
    .where(eq(folders.organizationId, organizationId));

/**
 * The ids of the folders of organization `organizationId` hidden from every plugin (ADR 0061), from
 * one read of its flat folder list through `db`: every limited folder and all inside it, as no
 * folder names a plugin.
 */
export async function foldersHiddenFromPlugins(
  db: Queryable,
  organizationId: string,
): Promise<Set<string>> {
  const rows = await folderRows(db, organizationId);
  const namingNobody = rows.map((row) => ({ ...row, people: [] }));
  return hiddenFolders(namingNobody, { membershipId: '', role: 'viewer' });
}

/**
 * Works out a signed-in person's {@link Sight}: the one place deciding who sees which folder and
 * what they may do there.
 */
@Injectable()
export class SightService {
  constructor(private readonly database: Database) {}

  /**
   * The sight of `signedIn` now, read through `db` (pass the transaction of a change, after taking
   * the organization's folder lock, so the change sees settled access). The Owner and Admins see
   * everything and hold every level without a read; a plugin costs a read of the organization's
   * flat folder list, anyone else also of its Default level. A person's call through a plugin
   * screen sees only what both they and the plugin see (ADR 0091).
   */
  async of(signedIn: SignedInContext, db: Queryable = this.database.db): Promise<Sight> {
    const { organizationId } = signedIn.membership;
    if (signedIn.plugin) return this.ofPlugin(organizationId, db);
    const person = await this.ofPerson(signedIn, db);
    if (!signedIn.throughPlugin) return person;
    return person.narrowedToPlugin(await foldersHiddenFromPlugins(db, organizationId));
  }

  /** The sight of the person `signedIn` names, as they see for themselves. */
  private async ofPerson(signedIn: SignedInContext, db: Queryable): Promise<Sight> {
    const { id: membershipId, organizationId, role } = signedIn.membership;
    if (seesEverything(role)) return Sight.everything();
    const defaultLevel = await defaultLevelOf(db, organizationId);
    const rows = await db
      .select({
        id: folders.id,
        parentId: folders.parentId,
        limited: folders.limited,
        // Only this person's own level matters for what they see and do.
        level: sql<FolderLevel | null>`(
          select ${folderPeople.level} from ${folderPeople}
          where ${folderPeople.folderId} = ${folders.id}
            and ${folderPeople.membershipId} = ${membershipId})`,
      })
      .from(folders)
      .where(eq(folders.organizationId, organizationId));
    const levels = new Map(rows.map(({ id, level }) => [id, level ?? undefined]));
    return sightOf({ membershipId, role }, rows, (id) => levels.get(id), defaultLevel);
  }

  /**
   * A plugin's sight in organization `organizationId` (ADR 0061), from one read of its flat folder
   * list: every limited folder, and all inside it, is hidden, as no folder names a plugin.
   */
  private async ofPlugin(organizationId: string, db: Queryable): Promise<Sight> {
    return Sight.ofPlugin(await foldersHiddenFromPlugins(db, organizationId));
  }

  /**
   * The sight of each of `people`, members of organization `organizationId`, by membership id,
   * from one read of its Default level, folders and folder people through `db`: what each of them
   * could see and do, as for a change naming them.
   */
  async ofEach(
    organizationId: string,
    people: readonly SightPerson[],
    db: Queryable = this.database.db,
  ): Promise<Map<string, Sight>> {
    if (people.length === 0) return new Map();
    const defaultLevel = await defaultLevelOf(db, organizationId);
    const rows = await folderRows(db, organizationId);
    const named = await db
      .select({
        folderId: folderPeople.folderId,
        membershipId: folderPeople.membershipId,
        level: folderPeople.level,
      })
      .from(folderPeople)
      .where(
        inArray(
          folderPeople.membershipId,
          people.map(({ membershipId }) => membershipId),
        ),
      );
    const levels = new Map(
      named.map(({ folderId, membershipId, level }) => [`${membershipId} ${folderId}`, level]),
    );
    return new Map(
      people.map((person) => [
        person.membershipId,
        seesEverything(person.role)
          ? Sight.everything()
          : sightOf(
              person,
              rows,
              (folderId) => levels.get(`${person.membershipId} ${folderId}`),
              defaultLevel,
            ),
      ]),
    );
  }
}
