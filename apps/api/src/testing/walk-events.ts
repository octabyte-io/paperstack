import { expect } from 'vitest';
import type { Activity } from '../audit/activities.js';
import { eventOfActivity } from '../events/activity-events.js';
import { eventsSent } from '../events/event-catalogue.js';
import { eventCatalogue } from '../events/event-shapes.js';

// The recording walk's check on events (see the ADR on every activity saying which event it
// sends): call by call, the events saved next to the entries, and at its end, that every event the
// catalogue still promises was really sent.

type Sql = (statement: string) => Promise<Record<string, unknown>[]>;

/** Every entry saved, with the name of the event it sent (`null` for none). */
const entriesWithEvents = `select a.activity, e.name, e.version, e.data,
                                  e.happened_at = a.happened_at as same_moment
                           from audit_entries a left join events e on e.audit_entry_id = a.id`;

/**
 * The activities the activity → event list says send an event, and every event name still sent:
 * one it names, at its latest version.
 */
const { activities: sendingActivities, names: eventsStillSent } = eventsSent(
  eventCatalogue,
  eventOfActivity,
);

/**
 * What the recording walk saw, call by call: every activity written and every event sent. There is
 * no exception list: an event only a background job sends needs a walk step, or a job test noting
 * what it saved here too.
 */
export class WalkSends {
  private readonly activities = new Set<string>();
  private readonly events = new Set<string>();

  /** Notes every entry, and the event it sent, saved in `sql`'s database now. */
  async note(sql: Sql): Promise<void> {
    for (const { activity, name } of await sql(entriesWithEvents)) {
      this.activities.add(String(activity));
      if (typeof name === 'string') this.events.add(name);
    }
  }

  /**
   * One line for each event name still sent that was never seen, then for each activity sending an
   * event that was never written; none when the walk saw them all.
   */
  missing(): string[] {
    return [
      ...eventsStillSent
        .filter((name) => !this.events.has(name))
        .map((name) => `the event ${name} was never sent`),
      ...sendingActivities
        .filter((activity) => !this.activities.has(activity))
        .map((activity) => `the activity ${activity} was never written`),
    ];
  }
}

/** The events a walk call's `ready` made straight in the database, which nothing sent. */
const madeEvents = new Set<string>();

/** Notes event `id` as made for a walk call (see `Call.ready`), so no check counts it as sent. */
export function madeForTheWalk(id: string): void {
  madeEvents.add(id);
}

/** The names of every event saved, but those made for a walk call. */
export const sentEvents = async (sql: Sql): Promise<string[]> =>
  (await sql('select id::text, name from events'))
    .filter(({ id }) => !madeEvents.has(String(id)))
    .map(({ name }) => String(name));

/**
 * Checks that each entry written sent exactly the event the activity → event list names for it
 * (none for an activity sending none), at its latest version, fitting that version's shape, at the
 * entry's moment, and that no event was saved without an entry. Notes them all in `seen`.
 */
export async function expectEventsOfEntries(sql: Sql, seen: WalkSends): Promise<void> {
  const rows = await sql(entriesWithEvents);
  for (const { activity, name, version, data, same_moment } of rows) {
    const event = eventOfActivity[activity as Activity];
    if (event === null) {
      expect({ activity, name }).toEqual({ activity, name: null });
      continue;
    }
    const latest = eventCatalogue.latest(event);
    expect({ activity, name, version, same_moment }).toEqual({
      activity,
      name: event,
      version: latest?.version,
      same_moment: true,
    });
    expect(latest?.shape.data.safeParse(data).error).toBeUndefined();
  }
  expect((await sentEvents(sql)).length).toBe(rows.filter(({ name }) => name !== null).length);
  await seen.note(sql);
}
