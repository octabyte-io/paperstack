import type { FolderLevel } from '../database/schema/index.js';
import { documentNotFound } from '../documents/document-not-found.js';
import { documentLevel, type SightDocument } from './document-level.js';
import { levelTooLow } from './level-too-low.js';
import { type Levels, reaches } from './levels.js';

/** Manage access everywhere: what the Owner and Admins hold. */
const everyLevel: Levels = { top: 'manage', folders: new Map() };

/** View everywhere: the least anyone seeing a folder holds. */
const viewOnly: Levels = { top: 'view', folders: new Map() };

/**
 * What one signed-in person can see and do, worked out for one request (see the ADRs on folder
 * access being decided in one place and on folder levels being checked inside Sight): the folders
 * hidden from them, and their level in every folder and at the top, already lowered by their role;
 * and, through their membership, the limited documents they are named on (see the ADR on a
 * document's access being its own table checked inside Sight). The Owner and Admins see
 * everything, with nothing hidden, and hold Manage access everywhere. Get one from
 * `SightService.of`.
 */
export class Sight {
  private constructor(
    private readonly hidden: ReadonlySet<string>,
    /**
     * Whether the person is the Owner or an Admin, who see everything: also what is left to them
     * alone in the trash.
     */
    readonly seesEverything: boolean,
    private readonly levels: Levels,
    /**
     * The person's membership, which a limited document must name for them to see it; none
     * (`undefined`) for the Owner and Admins, who see every document, and `null` for a plugin,
     * which sees no limited document (ADR 0061).
     */
    readonly membershipId: string | null | undefined,
  ) {}

  /** The sight of someone who sees everything: the Owner and Admins. */
  static everything(): Sight {
    return new Sight(new Set(), true, everyLevel, undefined);
  }

  /**
   * The sight of a plugin (ADR 0061): the folders `hidden` (ids, every limited folder and all inside
   * them) and every limited document are hidden from it; everywhere else it holds every level, as
   * its scopes are its only limit there.
   */
  static ofPlugin(hidden: ReadonlySet<string>): Sight {
    return new Sight(hidden, false, everyLevel, null);
  }

  /**
   * The sight of membership `membershipId`, from whom the folders `hidden` (ids) are hidden, with
   * their `levels`, and what is left to the Owner and Admins: anyone but them, even with nothing
   * hidden. Without `levels` (a sight only filtering what is seen) they hold View everywhere.
   */
  static hiding(
    membershipId: string,
    hidden: ReadonlySet<string>,
    levels: Levels = viewOnly,
  ): Sight {
    return new Sight(hidden, false, levels, membershipId);
  }

  /**
   * This sight narrowed to never more than a plugin's (ADR 0091): the folders `hiddenFromPlugins`
   * (every limited folder and all inside them) and every limited document are hidden too, and
   * nothing is left to the Owner and Admins alone; the levels stay the person's.
   */
  narrowedToPlugin(hiddenFromPlugins: ReadonlySet<string>): Sight {
    return new Sight(new Set([...this.hidden, ...hiddenFromPlugins]), false, this.levels, null);
  }

  /** The ids of the folders hidden from the person; none for the Owner and Admins. */
  get hiddenFolderIds(): string[] {
    return [...this.hidden];
  }

  /** Whether the person can see folder `id`. An id that is no folder isn't hidden: check it exists. */
  canSeeFolder(id: string): boolean {
    return !this.hidden.has(id);
  }

  /** The folders of `folders` the person can see, in the same order. */
  visibleFolders<Folder extends { id: string }>(folders: readonly Folder[]): Folder[] {
    return folders.filter((folder) => this.canSeeFolder(folder.id));
  }

  /** The person's level at the top: the Default level lowered by their role. */
  get topLevel(): FolderLevel {
    return this.levels.top;
  }

  /**
   * The person's level in folder `folderId`, or at the top when `null`. A folder made after the
   * sight was read counts as at the top: give a new folder its parent's level instead.
   */
  levelIn(folderId: string | null): FolderLevel {
    if (folderId === null) return this.levels.top;
    return this.levels.folders.get(folderId) ?? this.levels.top;
  }

  /**
   * Where the person's level includes `needed`: whether it does at the top (and so in every folder
   * the sight doesn't know), and the folders where it is the other way round.
   */
  reaching(needed: FolderLevel): { atTop: boolean; except: string[] } {
    const atTop = reaches(this.levels.top, needed);
    const except = [...this.levels.folders]
      .filter(([, level]) => reaches(level, needed) !== atTop)
      .map(([id]) => id);
    return { atTop, except };
  }

  /**
   * Refuses with `403 level_too_low` unless the person's level in folder `folderId` (the top when
   * `null`) includes `needed`. Check that they can see it first, so a hidden folder answers `404`.
   */
  require(folderId: string | null, needed: FolderLevel): void {
    if (!reaches(this.levelIn(folderId), needed)) throw levelTooLow();
  }

  /**
   * The person's level on `document`: the lowest of their role, their level in its folder and,
   * for a limited document, the level it names them with; `undefined` when they can't see it.
   */
  levelOn(document: SightDocument): FolderLevel | undefined {
    if (this.seesEverything) return 'manage';
    const inFolder =
      document.folderId === null || this.canSeeFolder(document.folderId)
        ? this.levelIn(document.folderId)
        : undefined;
    return documentLevel(document, inFolder);
  }

  /**
   * Refuses with `404 document_not_found` unless the person sees `document`, then with
   * `403 level_too_low` unless their level on it includes `needed`.
   */
  requireOn(document: SightDocument, needed: FolderLevel): void {
    const level = this.levelOn(document);
    if (level === undefined) throw documentNotFound();
    if (!reaches(level, needed)) throw levelTooLow();
  }
}
