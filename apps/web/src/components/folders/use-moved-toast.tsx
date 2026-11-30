'use client';

import { Toast } from '@paperstack/ui/components/toast';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import type { Place } from '@/folder-picker';
import { folderAddress } from '@/folder-tree';

/** A move just made, as its toast tells it. */
interface Move {
  /** "Moved Acme Corp to Clients". */
  line: string;
  /** Where it went, which Open folder opens. */
  to: Place;
  /** Takes the move back, answering why not when it couldn't. */
  undo: () => Promise<string | undefined>;
}

/** A move to make with {@link useMovedToast}'s `move`. */
interface Moving<Item> {
  /** Where it sits now, where Undo puts it back. */
  from: Place;
  /** Where it goes. */
  to: Place;
  /**
   * Sends it to `place`, answering it as it is there, why not, or that the person backed out of a
   * warning (it stays where it is, with nothing to say).
   */
  send: (place: Place) => Promise<{ moved: Item } | { why: string } | { backedOut: true }>;
  /** The toast's line once it moved there. */
  line: (moved: Item) => string;
  /** Hears of it placed: moved there, or `undone` (back where it was). */
  placed: (moved: Item, undone: boolean) => void;
}

type Shown = { move: Move; busy: boolean; key: number } | { error: string; key: number };

/**
 * The toast after moving a folder or a document: `show(move)` says "Moved X to Y" with **Open
 * folder** (goes to where it went) and **Undo** (takes the move back; a refusal shows as a red
 * toast). `move(moving)` makes the move and then shows it, answering why not when it couldn't
 * (nothing when the person backed out of a warning).
 * Render `toast` once on the page.
 */
export function useMovedToast() {
  const router = useRouter();
  const [shown, setShown] = useState<Shown>();
  const close = useCallback(() => {
    setShown(undefined);
  }, []);
  const show = useCallback((move: Move) => {
    setShown((last) => ({ move, busy: false, key: (last?.key ?? 0) + 1 }));
  }, []);

  const move = async <Item,>(moving: Moving<Item>): Promise<string | undefined> => {
    const there = await moving.send(moving.to);
    if ('why' in there) return there.why;
    if ('backedOut' in there) return undefined;
    moving.placed(there.moved, false);
    show({
      line: moving.line(there.moved),
      to: moving.to,
      undo: async () => {
        const back = await moving.send(moving.from);
        if ('why' in back) return back.why;
        if ('backedOut' in back) return undefined;
        moving.placed(back.moved, true);
        return undefined;
      },
    });
    return undefined;
  };

  const undo = (move: Move, key: number) => {
    setShown({ move, busy: true, key });
    void move.undo().then((error) => {
      setShown(error === undefined ? undefined : { error, key: key + 1 });
    });
  };

  const toast =
    shown === undefined ? null : 'error' in shown ? (
      <Toast key={shown.key} tone="error" onClose={close}>
        {shown.error}
      </Toast>
    ) : (
      <Toast
        key={shown.key}
        onClose={close}
        actions={[
          {
            label: 'Open folder',
            onClick: () => {
              close();
              router.push(shown.move.to === null ? '/' : folderAddress(shown.move.to));
            },
          },
          {
            label: 'Undo',
            busy: shown.busy,
            onClick: () => {
              undo(shown.move, shown.key);
            },
          },
        ]}
      >
        {shown.move.line}
      </Toast>
    );
  return { move, toast };
}
