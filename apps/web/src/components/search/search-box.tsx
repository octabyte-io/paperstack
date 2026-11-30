'use client';

import { ArrowLeft, Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { fillsBar } from '@paperstack/ui/components/app-shell';
import { IconButton } from '@paperstack/ui/components/icon-button';
import { cn } from '@paperstack/ui/lib/cn';
import { useSearchTyping } from '@/components/search/search-typing';
import { searchAddress } from '@/search-address';

/** Whether the person is typing somewhere a `/` is text: a text box, a text area or an editable area. */
function typingIn(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  );
}

/**
 * The search box in the top bar. Typing alone does nothing; Enter with words opens the results at
 * `/search?q=<words>` as a new history step. It holds the words it shares with the search page's
 * filter buttons (see `SearchTyping`): the results page's own at first, so a typo can be fixed and
 * searched again. × and Esc clear it, and `/` anywhere puts the cursor in it
 * unless the person is typing in another field. Below `sm` only a magnifier shows: it turns the
 * whole top bar into the box (marked with `fillsBar`, which the rest of the bar hides for) until
 * the back arrow closes it.
 */
export function SearchBox() {
  const router = useRouter();
  const box = useRef<HTMLInputElement>(null);
  const { typed, setTyped } = useSearchTyping();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.defaultPrevented || typingIn(event.target)) return;
      event.preventDefault();
      setOpen(true);
      box.current?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  function clear() {
    setTyped('');
    box.current?.focus();
  }

  return (
    <div
      {...fillsBar(open)}
      className={cn(
        'flex min-w-0 items-center gap-1 sm:max-w-2xl sm:flex-1',
        open ? 'flex-1' : 'ml-auto sm:ml-0',
      )}
    >
      {open ? (
        <IconButton
          aria-label="Close the search"
          title="Close the search"
          onClick={() => {
            setOpen(false);
          }}
        >
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
        </IconButton>
      ) : (
        <IconButton
          size="md"
          aria-label="Search"
          title="Search"
          onClick={() => {
            setOpen(true);
          }}
          className="sm:hidden"
        >
          <Search aria-hidden className="size-4" strokeWidth={1.75} />
        </IconButton>
      )}
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (typed.trim() === '') return;
          router.push(searchAddress(typed));
        }}
        className={cn(
          'h-9 min-w-0 flex-1 items-center gap-2 rounded-ctl border border-line bg-surface/60 pr-1 pl-3 text-sm focus-within:border-accent/60 focus-within:bg-surface focus-within:ring-2 focus-within:ring-accent/25',
          open ? 'flex' : 'hidden sm:flex',
        )}
      >
        <Search aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
        <input
          ref={box}
          type="search"
          value={typed}
          placeholder="Search documents"
          aria-label="Search documents"
          enterKeyHint="search"
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            clear();
          }}
          className="h-8 min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:appearance-none"
        />
        {typed !== '' && (
          <IconButton aria-label="Clear the search" title="Clear the search" onClick={clear}>
            <X aria-hidden className="size-4" />
          </IconButton>
        )}
      </form>
    </div>
  );
}
