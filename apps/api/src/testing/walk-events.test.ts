import { describe, expect, it } from 'vitest';
import { eventOfActivity } from '../events/activity-events.js';
import { WalkSends } from './walk-events.js';

/** A database holding one entry per activity the list says sends an event, with that event. */
const everyEntryBut =
  (...left: string[]) =>
  (): Promise<Record<string, unknown>[]> =>
    Promise.resolve(
      Object.entries(eventOfActivity)
        .filter(([activity, name]) => name !== null && !left.includes(activity))
        .map(([activity, name]) => ({ activity, name })),
    );

describe('what the recording walk saw sent', () => {
  it('misses nothing once every sending activity was written with its event', async () => {
    const seen = new WalkSends();

    await seen.note(everyEntryBut());

    expect(seen.missing()).toEqual([]);
  });

  it('names the activity and the event a walk missing its tag delete never wrote or sent', async () => {
    const seen = new WalkSends();

    await seen.note(everyEntryBut('tag.deleted'));

    expect(seen.missing()).toEqual([
      'the event tag.deleted was never sent',
      'the activity tag.deleted was never written',
    ]);
  });

  it('names only the activity when another activity still sends its event', async () => {
    const seen = new WalkSends();

    await seen.note(everyEntryBut('invite.link_made'));

    expect(seen.missing()).toEqual(['the activity invite.link_made was never written']);
  });

  it('counts what was seen across every call of the walk', async () => {
    const seen = new WalkSends();

    await seen.note(everyEntryBut('tag.deleted'));
    await seen.note(() => Promise.resolve([{ activity: 'tag.deleted', name: 'tag.deleted' }]));

    expect(seen.missing()).toEqual([]);
  });

  it('counts no event for an entry that sent none', async () => {
    const seen = new WalkSends();

    await seen.note(everyEntryBut('tag.deleted'));
    await seen.note(() => Promise.resolve([{ activity: 'tag.deleted', name: null }]));

    expect(seen.missing()).toEqual(['the event tag.deleted was never sent']);
  });
});
