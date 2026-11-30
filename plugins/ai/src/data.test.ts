// AI's plugin data as its own migration makes it (ADR 0123): an AI run per document and an AI
// suggestion per suggested value, both empty on install and kept per organization.
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { slow, startAi } from '../testing/ai.js';
import { aiRuns } from './data/ai-runs.js';
import { aiSuggestions } from './data/ai-suggestions.js';

describe('AI’s plugin data', slow, () => {
  it('starts with no runs and no suggestions', async () => {
    await using ps = await startAi();

    expect(await ps.db.select().from(aiRuns)).toEqual([]);
    expect(await ps.db.select().from(aiSuggestions)).toEqual([]);
  });

  it('keeps one run per document and its suggestions, each waiting until decided', async () => {
    await using ps = await startAi();
    const documentId = randomUUID();
    await ps.db.insert(aiRuns).values({
      documentId,
      versionId: randomUUID(),
      versionNumber: 1,
      state: 'waiting',
      startedHow: 'upload',
    });
    await ps.db.insert(aiSuggestions).values([
      { documentId, versionNumber: 1, kind: 'title', value: 'Invoice #1042 from Acme' },
      { documentId, versionNumber: 1, kind: 'description', value: 'An invoice for paper.' },
    ]);

    await expect(
      ps.db.insert(aiRuns).values({
        documentId,
        versionId: randomUUID(),
        versionNumber: 2,
        state: 'waiting',
        startedHow: 'asked',
      }),
    ).rejects.toThrow();
    const suggestions = await ps.db
      .select({
        kind: aiSuggestions.kind,
        state: aiSuggestions.state,
        edited: aiSuggestions.edited,
        decidedBy: aiSuggestions.decidedBy,
      })
      .from(aiSuggestions);
    expect(suggestions).toEqual([
      { kind: 'title', state: 'suggested', edited: false, decidedBy: null },
      { kind: 'description', state: 'suggested', edited: false, decidedBy: null },
    ]);
  });
});
