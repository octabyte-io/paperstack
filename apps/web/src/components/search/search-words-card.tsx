'use client';

import { replaceSearchWord } from '@paperstack/search-words';
import { Button } from '@paperstack/ui/components/button';
import { Card } from '@paperstack/ui/components/card';
import { CircleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { LearnMore } from '@/components/learn-more';
import { learnMore } from '@/learn-more';
import { searchAddress } from '@/search-address';
import { problemText, type SearchWordProblem } from '@/search-word-problems';

/** A word as typed, struck through in red: the word the api didn't understand. */
function TypedWord({ children }: { children: string }) {
  return (
    <code className="rounded bg-hover px-1.5 py-0.5 font-mono text-xs break-all text-danger line-through decoration-danger/60">
      {children}
    </code>
  );
}

/**
 * The card the Results page shows instead of results when the api didn't understand some of the
 * search words `words` (as typed): every word in `problems` with what it says about it, and a button for each guess or person to choose, then "Learn more" about every search key. A button puts its
 * word in place of the word not understood, every other character kept, and searches again as a
 * new step in the browser's history, so Back returns to the mistake. Solid: it is content.
 */
export function SearchWordsCard({
  words,
  problems,
}: {
  words: string;
  problems: readonly SearchWordProblem[];
}) {
  const router = useRouter();
  const searchWith = (problem: SearchWordProblem, word: string) => {
    router.push(searchAddress(replaceSearchWord(words, problem, word)));
  };
  return (
    <div className="px-4 py-4 sm:px-5">
      <Card role="alert" aria-label="Search words not understood" className="p-4">
        <div className="flex items-center gap-2 font-medium">
          <CircleAlert aria-hidden className="size-4 shrink-0 text-danger" strokeWidth={1.75} />
          {problems.length === 1
            ? '1 word wasn’t understood, so nothing was searched'
            : `${String(problems.length)} words weren’t understood, so nothing was searched`}
        </div>
        <ul className="mt-3 space-y-3">
          {problems.map((problem) => {
            const { sentence, aside } = problemText(problem);
            return (
              <li
                key={problem.start}
                className="rounded-ctl border border-line bg-surface-2 p-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <TypedWord>{problem.word}</TypedWord>
                  <span>{sentence}</span>
                </div>
                {problem.suggestion !== undefined && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-ink-2">Did you mean</span>
                    <Button
                      size="sm"
                      variant="primary"
                      className="h-auto min-h-7 max-w-full font-semibold break-all whitespace-normal"
                      onClick={() => {
                        if (problem.suggestion !== undefined)
                          searchWith(problem, problem.suggestion);
                      }}
                    >
                      {problem.suggestion}
                    </Button>
                    <span className="-ml-1.5 text-ink-2">?</span>
                  </div>
                )}
                {problem.choices !== undefined && problem.choices.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {problem.choices.map((choice) => (
                      <Button
                        key={choice}
                        size="sm"
                        className="h-auto min-h-7 max-w-full break-all whitespace-normal"
                        onClick={() => {
                          searchWith(problem, choice);
                        }}
                      >
                        {choice}
                      </Button>
                    ))}
                  </div>
                )}
                {aside !== undefined && <p className="mt-2 text-xs text-ink-3">{aside}</p>}
              </li>
            );
          })}
        </ul>
        <p className="mt-3">
          <LearnMore target={learnMore.searchWords} />
        </p>
      </Card>
    </div>
  );
}
