'use client';

import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { searchAddress } from '@/search-address';

/** The search words in the top-bar box, shared by the box and the search page's filter buttons. */
interface SearchTypingState {
  /** The text in the box now, typing not yet sent with Enter included. */
  typed: string;
  setTyped: (typed: string) => void;
  /** The search words of the search that last ran: the page address's, or a click's since. */
  ran: string;
  /**
   * Puts `words` in the box and searches for them at once, keeping an open details panel or
   * viewer (`&document=`, `&preview`) in the address: as a new history step, or in place of the
   * current one (`replace`).
   */
  search: (words: string, step: 'push' | 'replace') => void;
}

const SearchTypingContext = createContext<SearchTypingState | undefined>(undefined);

/** The parts of the address that open a result's details panel or its viewer. */
const panelParts = new Set(['document', 'preview']);

/**
 * The address of the results for `words`, exactly as `searchAddress` writes it, with the details
 * panel or viewer open now kept open: its parts of the address kept as they are.
 */
function keptAddress(words: string): string {
  const kept = window.location.search
    .slice(1)
    .split('&')
    .filter((part) => panelParts.has(decodeURIComponent(part.split('=')[0] ?? '')));
  return [searchAddress(words), ...kept].join('&');
}

/**
 * Holds the search words the box and the filter buttons share, starting from the page address's
 * `words` (none on pages other than the results) and starting over each time they change.
 */
export function SearchTyping({ words = '', children }: { words?: string; children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState({ words, typed: words, ran: words });
  // A new address brings its own words.
  if (state.words !== words) setState({ words, typed: words, ran: words });
  const shared: SearchTypingState = {
    typed: state.typed,
    ran: state.ran,
    setTyped: (typed) => {
      setState((now) => ({ ...now, typed }));
    },
    search: (searched, step) => {
      setState((now) => ({ ...now, typed: searched, ran: searched }));
      const address = keptAddress(searched);
      if (step === 'push') router.push(address);
      else router.replace(address);
    },
  };
  return <SearchTypingContext value={shared}>{children}</SearchTypingContext>;
}

/** The search words the box and the filter buttons share (see {@link SearchTyping}). */
export function useSearchTyping(): SearchTypingState {
  const shared = useContext(SearchTypingContext);
  if (!shared) throw new Error('useSearchTyping is used outside SearchTyping.');
  return shared;
}
