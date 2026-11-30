'use client';

import { Button } from '@paperstack/ui/components/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef } from 'react';
import { usePhone } from '@/components/use-phone';
import type { Document } from '@/document-list';
import { type ViewerStep, viewerKey } from '@/viewer-step';

// Controls that take the arrow keys themselves: text fields, edit-in-place fields, pickers, menus,
// tabs and the like, wherever they sit (the details panel floating over the viewer included).
const arrowControls = [
  'input',
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
  ...[
    'textbox',
    'searchbox',
    'combobox',
    'listbox',
    'menu',
    'menubar',
    'tree',
    'grid',
    'tablist',
    'radiogroup',
    'slider',
    'spinbutton',
  ].map((role) => `[role="${role}"]`),
].join(', ');

// What shows while a menu or a picker's list is open.
const openMenus = '[role="menu"], [role="listbox"]';

/**
 * The viewer's previous/next document steps through `items` (the list's loaded rows, in order)
 * from `viewing`, by the top bar's buttons and the plain ← and → keys (desktop only, see
 * {@link viewerKey}). Previous stops at the first row; at the last loaded row, while there are
 * `more`, Next asks `showMore` and moves on once the next row arrives (when it fails, Next can be
 * pressed again); at the true end it stops. Nothing wraps around. `step` shows the other document.
 */
export function useViewerSteps({
  viewing,
  items,
  more,
  loading,
  showMore,
  step,
}: {
  viewing: Document | undefined;
  items: readonly Document[];
  more: boolean;
  loading: boolean;
  showMore: () => void;
  step: (document: Document) => void;
}) {
  const buttons = !usePhone();
  const at = viewing ? items.findIndex(({ id }) => id === viewing.id) : -1;
  const previous = at > 0 ? items[at - 1] : undefined;
  const next = at === -1 ? undefined : items[at + 1];
  const loadsMore = at !== -1 && next === undefined && more;
  // The document Next was pressed on while the rows after it load; Next moves on once they arrive.
  const waitingOn = useRef<string>(undefined);
  const go = useCallback(
    (to: ViewerStep) => {
      if (to === 'previous') {
        if (previous) step(previous);
      } else if (next) step(next);
      else if (loadsMore && !loading && viewing) {
        waitingOn.current = viewing.id;
        showMore();
      }
    },
    [previous, next, loadsMore, loading, viewing, step, showMore],
  );
  useEffect(() => {
    if (waitingOn.current === undefined) return;
    if (waitingOn.current !== viewing?.id) waitingOn.current = undefined;
    else if (next) {
      waitingOn.current = undefined;
      step(next);
    }
  }, [viewing, next, step]);
  const canPrevious = previous !== undefined;
  const canNext = next !== undefined || loadsMore;
  useEffect(() => {
    if (!viewing) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : undefined;
      const to = viewerKey(event, {
        buttons,
        typing: target?.closest(arrowControls) != null,
        menuOpen: document.querySelector(openMenus) !== null,
        previous: canPrevious,
        next: canNext,
      });
      if (!to) return;
      event.preventDefault();
      go(to);
    };
    // Heard on the way down: the viewer's dialog keeps key presses inside from reaching the window.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [viewing, buttons, canPrevious, canNext, go]);
  return { previous: canPrevious, next: canNext, go };
}

/**
 * The viewer's small previous/next document buttons for its top bar (hidden on phones), greyed
 * where there is nowhere to go, their tooltips naming the ← and → keys.
 */
export function ViewerStepButtons({
  previous,
  next,
  go,
}: {
  previous: boolean;
  next: boolean;
  go: (to: ViewerStep) => void;
}) {
  return (
    <span className="flex items-center max-md:hidden">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous document"
        title="Previous document (←)"
        aria-keyshortcuts="ArrowLeft"
        disabled={!previous}
        onClick={() => {
          go('previous');
        }}
      >
        <ChevronLeft aria-hidden strokeWidth={1.75} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next document"
        title="Next document (→)"
        aria-keyshortcuts="ArrowRight"
        disabled={!next}
        onClick={() => {
          go('next');
        }}
      >
        <ChevronRight aria-hidden strokeWidth={1.75} />
      </Button>
    </span>
  );
}
