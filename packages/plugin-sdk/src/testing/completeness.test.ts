// The test environment answers the whole public file: every public operation in the public OpenAPI
// file has an answer from it, refusing a plugin a person-only call (`403 not_for_plugins`) counting
// as one, and every public event a plugin may hear is sent by it, or is one only PaperStack's own
// screens cause. Each answered operation also has a normal case in the shared checks, so its
// answer is checked against a real api too.
import { operationsWithNormalCase } from '@paperstack/shared-checks';
import { describe, expect, it } from 'vitest';

import publicFile from '../../../../apps/api/openapi.public.json' with { type: 'json' };
import { hearableEvents } from '../manifest/plugin-events.js';
import { operations } from './in-memory/public-file.js';
import { answeredOperations } from './in-memory/server.js';
import { eventsFromScreensOnly, eventsSent } from './in-memory/world.js';

describe('the test environment against the public file', () => {
  it('answers every public operation', () => {
    const answered = new Set([
      ...answeredOperations,
      ...operations.filter((operation) => operation.personOnly).map((operation) => operation.id),
    ]);
    const unanswered = operations
      .map((operation) => operation.id)
      .filter((id) => !answered.has(id));

    expect(unanswered).toEqual([]);
  });

  it('sends every public event a plugin may hear, but those only PaperStack’s own screens cause', () => {
    const events = new Set(Object.keys(publicFile.webhooks).map((key) => key.split(' ')[0] ?? ''));
    const sent = new Set<string>(eventsSent);
    const fromScreens = new Set<string>(eventsFromScreensOnly);

    expect([...sent, ...fromScreens].filter((name) => !events.has(name))).toEqual([]);
    expect([...sent].filter((name) => fromScreens.has(name))).toEqual([]);
    expect(
      [...events].filter(
        (name) => hearableEvents.has(name) && !sent.has(name) && !fromScreens.has(name),
      ),
    ).toEqual([]);
    expect([...sent, ...fromScreens].filter((name) => !hearableEvents.has(name))).toEqual([]);
  });

  it('has a normal case in the shared checks for every operation it answers', () => {
    expect(operationsWithNormalCase.toSorted()).toEqual(answeredOperations.toSorted());
  });
});
