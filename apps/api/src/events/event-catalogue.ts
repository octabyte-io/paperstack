import type { EventShape } from './event-shape-parts.js';

/** Every event name with its shapes, oldest version first: version `n` is the shape at index `n - 1`. */
export type EventShapeList = Readonly<Record<string, readonly [EventShape, ...EventShape[]]>>;

/**
 * What is known about events, worked out from their shapes alone: the names, and the latest
 * version of each (the one the recorder sends). There is no hand-kept "current version" mark:
 * writing a version 2 shape makes version 2 the one sent.
 */
export class EventCatalogue {
  /**
   * Throws when a version's mark names no other version of its event, or a replaced version has
   * no build (see {@link EventShape}).
   */
  constructor(private readonly shapes: EventShapeList) {
    for (const { name, version, shape } of this.all()) {
      const count = this.shapes[name]?.length ?? 0;
      const { replacedBy, deprecated } = shape;
      if (replacedBy !== undefined && !(replacedBy > version && replacedBy <= count)) {
        throw new Error(
          `${name} version ${String(version)} is replaced by version ${String(replacedBy)}, which is not a newer version of it`,
        );
      }
      if (replacedBy !== undefined && shape.build === undefined) {
        throw new Error(
          `${name} version ${String(version)} is replaced by version ${String(replacedBy)}, so it is still sent, yet it has no build to make its data from the change`,
        );
      }
      const use = deprecated?.use;
      if (use !== undefined && (use === version || !this.at(name, use))) {
        throw new Error(
          `${name} version ${String(version)} is deprecated for version ${String(use)}, which is no other version of it`,
        );
      }
    }
  }

  /** Every event name, such as `document.created`. */
  get names(): string[] {
    return Object.keys(this.shapes);
  }

  /** `name`'s shape at `version`, or `undefined` when there is no such name or version. */
  at(name: string, version: number): EventShape | undefined {
    if (!Object.hasOwn(this.shapes, name)) return undefined;
    return this.shapes[name]?.[version - 1];
  }

  /** `name`'s latest (highest) version and its shape, or `undefined` when `name` has no shape. */
  latest(name: string): { version: number; shape: EventShape } | undefined {
    if (!Object.hasOwn(this.shapes, name)) return undefined;
    const shapes: readonly EventShape[] = this.shapes[name] ?? [];
    const shape = shapes.at(-1);
    return shape && { version: shapes.length, shape };
  }

  /**
   * The versions of `name` the recorder sends whenever it sends `name`, oldest first: its latest,
   * and each one replaced by a newer one (see the ADR on every sent event version being kept until
   * 2.0). None when `name` has no shape.
   */
  versionsSentOf(name: string): number[] {
    const latest = this.latest(name)?.version;
    return this.all()
      .filter((each) => each.name === name)
      .filter(({ version, shape }) => version === latest || shape.replacedBy !== undefined)
      .map(({ version }) => version);
  }

  /** Every name and version with its shape, in the list's order, oldest version first. */
  all(): { name: string; version: number; shape: EventShape }[] {
    return Object.entries(this.shapes).flatMap(([name, shapes]) =>
      shapes.map((shape, index) => ({ name, version: index + 1, shape })),
    );
  }
}

/**
 * What the activity → event list `sends` (the event name each activity sends, `null` for none)
 * sends of `catalogue`'s events (see the ADR on every activity saying which event it sends, and
 * the ADR on every sent event version being kept until 2.0): the activities sending an event,
 * those sending each name, and which versions of a name are still sent. Only a name some activity
 * sends is, at its latest version and at each version marked replaced by a newer one: any other
 * version, or a name no activity sends any more, is no longer sent.
 */
export function eventsSent(
  catalogue: EventCatalogue,
  sends: Readonly<Record<string, string | null>>,
) {
  const sending = Object.entries(sends).filter(
    (pair): pair is [string, string] => pair[1] !== null,
  );
  const activitiesSending = (name: string) =>
    sending.filter(([, event]) => event === name).map(([activity]) => activity);
  const versionsStillSent = (name: string) =>
    activitiesSending(name).length > 0 ? catalogue.versionsSentOf(name) : [];
  const stillSent = (name: string, version: number) => versionsStillSent(name).includes(version);
  return {
    /** Every activity whose entries send an event. */
    activities: sending.map(([activity]) => activity),
    activitiesSending,
    stillSent,
    /** Every version of `name` still sent, oldest first. */
    versionsStillSent,
    /**
     * The version of `name` sent at 1.0, which a bare event name in a manifest means: its oldest
     * version still sent, as a sent version keeps being sent until 2.0. On 0.x it is the oldest
     * still sent too, though a bare name hears the newest there. `undefined` when no version of
     * `name` is sent.
     */
    versionSentAt1_0: (name: string): number | undefined => versionsStillSent(name)[0],
    /**
     * The version a plugin listening to `name` hears, on a PaperStack whose major version is
     * `major` (see the ADR on each plugin naming the version it wants): `version` when its manifest
     * names one (`name@N`); else, for a bare name, the version sent at 1.0 (on 0.x, the newest).
     * `undefined` when no version of `name` is sent.
     */
    versionHeard(name: string, version: number | undefined, major: number): number | undefined {
      if (version !== undefined) return version;
      return major === 0 ? versionsStillSent(name).at(-1) : versionsStillSent(name)[0];
    },
    /** Every event name still sent. */
    names: catalogue.names.filter((name) => activitiesSending(name).length > 0),
  };
}
