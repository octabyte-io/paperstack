import type { events } from '../database/schema/index.js';
import type { EventCatalogue } from './event-catalogue.js';
import { eventCatalogue, type EventName, type StoredEvent } from './event-shapes.js';

type EventRow = typeof events.$inferSelect;

/**
 * A stored event's envelope and data as they are in its row (its newest version), unchecked. Only
 * the recorder saves events, and it takes only known names, so the name is taken as one.
 */
export function envelopeOf(row: EventRow) {
  return {
    id: row.id,
    name: row.name as EventName,
    version: row.version,
    happenedAt: row.happenedAt.toISOString(),
    organizationId: row.organizationId,
    doer: { kind: row.doerKind, userId: row.doerUserId, pluginName: row.doerPluginName },
    subject: { kind: row.subjectKind, id: row.subjectId },
    auditEntryId: row.auditEntryId,
    data: row.data,
  };
}

/**
 * A stored event as a handler gets it, in `version` (its newest when left out; see the ADR on each
 * plugin naming the version it wants), its data checked against the shape of its name and that
 * version in `catalogue`. `undefined` when the event holds no data of that version (it was saved
 * before that version was sent). Throws when there is no such shape or the data doesn't fit it.
 */
export function checkedEvent(
  row: EventRow,
  version = row.version,
  catalogue: EventCatalogue = eventCatalogue,
): StoredEvent | undefined {
  const data = version === row.version ? row.data : row.olderVersions[String(version)];
  if (data === undefined) return undefined;
  const shape = catalogue.at(row.name, version)?.data;
  if (!shape) throw new Error(`There is no shape for version ${String(version)} of ${row.name}`);
  return { ...envelopeOf(row), version, data: shape.parse(data) } as StoredEvent;
}
