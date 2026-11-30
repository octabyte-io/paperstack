'use client';

import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { Fragment, type ReactNode } from 'react';
import type { NeedsAnswer } from '@/plugin-steps';

/** A plugin an answer names. */
type NamedPlugin = NeedsAnswer['plugins'][number];

/** A piece of the api's sentence starting at `at`: its own words, or where it names `plugin`. */
type SentencePart = { at: number; text: string; plugin?: NamedPlugin };

/** Whether `text` has a letter or digit at `at` (so a name found there is part of a longer word). */
const wordCharAt = (text: string, at: number): boolean => /[\p{L}\p{N}]/u.test(text.charAt(at));

/**
 * `detail` cut where it names each of `plugins` (as a whole word, after the name of the plugin it is
 * about, `subject`, which comes first in every such sentence), longer names found first so a name
 * inside another isn't taken for it; a plugin it doesn't name stays out. Nothing is added or left
 * out: the parts joined are `detail`.
 */
function sentenceParts(
  detail: string,
  subject: string,
  plugins: readonly NamedPlugin[],
): SentencePart[] {
  const subjectAt = detail.indexOf(subject);
  const from = subjectAt === -1 ? 0 : subjectAt + subject.length;
  const found: { at: number; end: number; plugin: NamedPlugin }[] = [];
  const taken = (at: number, end: number) => found.some((each) => at < each.end && each.at < end);
  const byLength = [...plugins].sort((a, b) => b.displayName.length - a.displayName.length);
  for (const plugin of byLength) {
    const { displayName } = plugin;
    if (displayName === '') continue;
    let at = detail.indexOf(displayName, from);
    while (at !== -1) {
      const end = at + displayName.length;
      if (!taken(at, end) && !wordCharAt(detail, at - 1) && !wordCharAt(detail, end)) {
        found.push({ at, end, plugin });
        break;
      }
      at = detail.indexOf(displayName, at + 1);
    }
  }
  found.sort((a, b) => a.at - b.at);
  const parts: SentencePart[] = [];
  let last = 0;
  for (const { at, end, plugin } of found) {
    if (at > last) parts.push({ at: last, text: detail.slice(last, at) });
    parts.push({ at, text: plugin.displayName, plugin });
    last = end;
  }
  if (last < detail.length) parts.push({ at: last, text: detail.slice(last) });
  return parts;
}

/**
 * The api's sentence `detail` word for word, each plugin it names a link to that plugin's row
 * (opening its details through `onOpenPlugin`) when it is in the list (`listed`), else plain.
 */
function LinkedSentence({
  answer: { detail, plugins },
  subject,
  listed,
  onOpenPlugin,
}: {
  answer: NeedsAnswer;
  subject: string;
  listed: ReadonlySet<string>;
  onOpenPlugin: (name: string) => void;
}) {
  return (
    <p className="text-sm text-ink">
      {sentenceParts(detail, subject, plugins).map(({ at, text, plugin }) =>
        plugin && listed.has(plugin.name) ? (
          <a
            key={at}
            href={`#plugin-${plugin.name}`}
            onClick={(event) => {
              event.preventDefault();
              onOpenPlugin(plugin.name);
            }}
            className="rounded-sm font-medium text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            {text}
          </a>
        ) : (
          <Fragment key={at}>{text}</Fragment>
        ),
      )}
    </p>
  );
}

/**
 * A pop-up (centred on desktop, a bottom sheet on phones) showing one of the api's answers about
 * plugins that need others (`answer`) about plugin `subject`: its sentence word for word, each plugin it names a link
 * (`onOpenPlugin`), with nothing of the web's own words in it. It asks `title`, `footer` holding its
 * buttons; `children` (such as why the last try failed) go under the sentence.
 */
export function PluginNeedsDialog({
  open,
  title,
  answer,
  subject,
  listed,
  busy = false,
  onClose,
  onOpenPlugin,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  answer: NeedsAnswer;
  subject: string;
  listed: ReadonlySet<string>;
  busy?: boolean;
  onClose: () => void;
  onOpenPlugin: (name: string) => void;
  footer: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SheetDialog open={open} title={title} busy={busy} onClose={onClose} footer={footer}>
      <div className="mx-4 space-y-3 rounded-panel border border-line bg-surface p-4">
        <LinkedSentence
          answer={answer}
          subject={subject}
          listed={listed}
          onOpenPlugin={onOpenPlugin}
        />
        {children}
      </div>
    </SheetDialog>
  );
}
