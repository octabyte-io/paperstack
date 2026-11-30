import { render, screen } from '@testing-library/react';
import { SandboxedSection } from '@/components/plugins/sandboxed-section';
import type { Document } from '@/document-list';
import type { PersonLooking } from '@/signed-in';
import { fakeFrame as fakeFrameIn } from '@/testing/fake-frame';
import { frameAddress, invoice, omar, wordCountUI } from '@/testing/word-count';

// Word count, a plugin that isn't official, with its one section drawn in a sandboxed frame: what
// the tests of our page's half of the message bridge draw.

export { frameAddress, invoice, omar };

/** Word count's one section, in its frame. */
const framed = {
  plugin: wordCountUI(),
  frame: frameAddress,
  section: { key: 'count', title: 'Word count', call: null, kind: 'read' },
} as const;

/** Draws Word count's section on `document` for `person`; its `refresh()` calls `onRefresh`. */
export function showSection(
  document: Document = invoice,
  person: PersonLooking = omar,
  onRefresh: () => void = () => undefined,
) {
  const section = (shown: Document, looking: PersonLooking) => (
    <SandboxedSection
      {...framed}
      document={shown}
      person={looking}
      onRefresh={onRefresh}
      onTurnedOff={() => undefined}
      onStale={() => Promise.resolve()}
    />
  );
  const drawn = render(section(document, person));
  return {
    ...drawn,
    redraw: (next: Document = document, nextPerson: PersonLooking = person) => {
      drawn.rerender(section(next, nextPerson));
    },
  };
}

export const theFrame = () => screen.getByTitle<HTMLIFrameElement>('Word count');

/** The fake frame page in Word count's frame. */
export const fakeFrame = (frame: HTMLIFrameElement = theFrame()) => fakeFrameIn(frame);
