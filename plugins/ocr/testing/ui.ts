// What OCR's screen tests share: a `status` answer to set, and section props that give it.
import type { SectionPropsOptions } from '@octabyte-io/paperstack-plugin-sdk/testing';

import manifest from '../manifest.json' with { type: 'json' };

/** What the `status` call answers: a read receipt, Done, with `changes` made to it. */
export const statusAnswer = (changes: Record<string, unknown> = {}) => ({
  versionId: '00000000-0000-4000-8000-0000000000aa',
  versionNumber: 1,
  status: 'done',
  reason: null,
  missingLanguages: [],
  note: null,
  languages: ['eng'],
  pages: 1,
  at: '2026-03-03T10:00:00.000Z',
  finishedAt: '2026-03-03T10:00:00.000Z',
  asked: false,
  justAdded: false,
  hasText: true,
  canRun: true,
  ...changes,
});

/** Section props options whose `status` call answers `answer`, as a Member. */
export const answered = (answer: ReturnType<typeof statusAnswer>): SectionPropsOptions => ({
  manifest,
  calls: { status: { answer } },
});
