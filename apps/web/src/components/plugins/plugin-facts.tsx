'use client';

import { Fact } from '@paperstack/ui/components/facts';
import { useEffect, useRef, useState } from 'react';
import { PluginTile } from '@/components/plugins/plugin-tile';
import { askPluginCall, type DocumentPluginUI } from '@/components/plugins/plugin-ui-registry';
import type { Document } from '@/document-list';
import { type FactOn, factShown, factsAnswer, type FactsAnswer } from '@/plugin-ui';

// Plugin facts (ADR 0107): the lines plugins add at the end of a document's Facts card, drawn by
// the app from one read call's answer, with no plugin code on the page. Each call named by the
// lines is asked once per document each time the panel opens, and again after any change to the
// document; each line shows on its own, so one bad line never touches another.

/** The address of a fact line's call: its plugin and call key. */
const callOf = ({ plugin, fact }: FactOn) => `${plugin.name}/${fact.call}`;

/**
 * The answers of the fact calls of `lines` on `document`, by call address: asked once each, again
 * whenever the document changes; the last answers stay until the new ones come. A call refused
 * because its plugin was turned off takes the plugin's entries off the page (`onOff`).
 */
function useFactAnswers(
  lines: readonly FactOn[],
  document: Document,
  onOff: (name: string) => void,
): ReadonlyMap<string, FactsAnswer> {
  const [answers, setAnswers] = useState<ReadonlyMap<string, FactsAnswer>>(new Map());
  const calls = [...new Map(lines.map((line) => [callOf(line), line])).values()];
  // The newest calls and hearer, so a new read of the plugin lists alone asks nothing again.
  const newest = useRef({ calls, onOff });
  useEffect(() => {
    newest.current = { calls, onOff };
  });
  const asked = calls.map(callOf).join(' ');
  // Any change to the document (its details, tags, version...) asks again.
  const shownAs = JSON.stringify(document);
  useEffect(() => {
    let gone = false;
    const { id } = JSON.parse(shownAs) as Document;
    for (const line of newest.current.calls) {
      void askPluginCall(
        { plugin: line.plugin, call: line.fact.call, documentId: id },
        factsAnswer,
      ).then((answer) => {
        if (gone) return;
        if (answer.kind === 'off') newest.current.onOff(line.plugin.name);
        setAnswers((known) => new Map(known).set(callOf(line), answer));
      });
    }
    return () => {
      gone = true;
    };
  }, [asked, shownAs]);
  return answers;
}

/**
 * The "From plugins" block at the end of `document`'s Facts card: each plugin fact line `ui` shows
 * on it (none in the trash, given `inTrash`), marked with its plugin's icon tile; "…" while its
 * call waits, nothing when it answers null, and "—" (hovering says the plugin couldn't answer)
 * when it fails. Nothing at all when no line shows.
 */
export function PluginFacts({
  ui,
  document,
  inTrash,
}: {
  ui: DocumentPluginUI;
  document: Document;
  inTrash: boolean;
}) {
  const lines = ui.facts(document, inTrash);
  const answers = useFactAnswers(lines, document, ui.turnedOff);
  const shown = lines.flatMap((line) => {
    const value = factShown(answers.get(callOf(line)), line.fact.key);
    return value.kind === 'hidden' ? [] : [{ line, value }];
  });
  if (shown.length === 0) return null;
  return (
    <div className="border-t border-line pt-1">
      <p className="pt-1.5 text-xs font-medium text-ink-3">From plugins</p>
      <dl>
        {shown.map(({ line: { plugin, fact }, value }) => (
          <Fact
            key={`${plugin.name}/${fact.key}`}
            name={fact.label}
            mark={<PluginTile plugin={plugin} />}
          >
            {value.kind === 'text' && (
              <span title={value.text} className="line-clamp-2">
                {value.text}
              </span>
            )}
            {value.kind === 'waiting' && <span className="text-ink-3">…</span>}
            {value.kind === 'failed' && (
              <span title={`${plugin.displayName} couldn’t answer`} className="text-ink-3">
                —
              </span>
            )}
          </Fact>
        ))}
      </dl>
    </div>
  );
}
