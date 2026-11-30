'use client';

import { Fact, Facts } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import { cn } from '@paperstack/ui/lib/cn';
import { Check, ChevronRight, CircleDashed, Copy } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import {
  type EntryEvent,
  type EventStatus,
  type HandlerLine,
  handlerLabel,
  handlerStateShown,
  type KeptEvent,
  noLongerKeptSentence,
  showsTries,
  statusShown,
  storedEventJson,
} from '@/audit-event';
import { type AuditEntry, toTheSecond } from '@/audit-entry';
import { useCopied } from '@/components/use-copied';
import { createApiClient } from '@/lib/api/client';

/**
 * The event `entry` sent: the one it already holds (an entry opened from its address comes from
 * the single entry answer), or else the single entry answer's, through the shared browser-side
 * client. Undefined while it loads or when it can't be had.
 */
export function useEntryEvent(entry: AuditEntry): EntryEvent | undefined {
  const held = 'event' in entry ? (entry.event as EntryEvent) : undefined;
  const [loaded, setLoaded] = useState<EntryEvent>();
  useEffect(() => {
    if (held !== undefined) return;
    let current = true;
    void createApiClient()
      .GET('/api/v1/audit-entries/{id}', { params: { path: { id: entry.id } } })
      .then(({ data }) => {
        if (current && data) setLoaded(data.event);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [entry.id, held]);
  return held ?? loaded;
}

/** The event's status as a pill beside its one plain sentence. */
function StatusLine({ status }: { status: EventStatus }) {
  const { short, sentence, tone, icon: Icon } = statusShown[status];
  return (
    <div className="flex items-start gap-2 py-2">
      <Pill tone={tone}>
        <Icon aria-hidden className="size-3" strokeWidth={2} />
        {short}
      </Pill>
      <span className="pt-0.5 text-xs text-ink-2">{sentence}</span>
    </div>
  );
}

/** The event's id, cut short to fit, with a button copying it whole. */
function EventId({ id }: { id: string }) {
  const { copied, copy } = useCopied();
  const Icon = copied ? Check : Copy;
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <span className="min-w-0 truncate font-mono text-xs" title={id}>
        {id}
      </span>
      <button
        type="button"
        aria-label="Copy event id"
        title={copied ? 'Copied' : 'Copy event id'}
        onClick={() => {
          copy(id);
        }}
        className="grid size-6 shrink-0 place-items-center rounded-ctl text-ink-2 hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <Icon aria-hidden className="size-3.5" />
      </button>
    </span>
  );
}

/** A handler's tries, one by one with their time and error, then when the next try is. */
function TryLine({
  line,
  label,
  now,
}: {
  line: HandlerLine;
  label: string;
  now: Date | undefined;
}) {
  const steps = line.tries.map((each, index) => ({
    title: `Try ${String(index + 1)} ${each.error === null ? 'worked' : 'failed'}`,
    at: each.at,
    error: each.error,
    failed: each.error !== null,
  }));
  if (line.nextTryAt !== null) {
    steps.push({ title: 'Next try', at: line.nextTryAt, error: null, failed: false });
  }
  return (
    <ol aria-label={`${label} tries`} className="mt-2 ml-1 border-l border-line">
      {steps.map((step) => (
        <li key={step.title} className="relative pb-2 pl-3.5 last:pb-0">
          <span
            aria-hidden
            className={cn(
              'absolute top-1.5 -left-[4.5px] size-2 rounded-full ring-2 ring-surface',
              step.failed ? 'bg-danger' : 'bg-ink-3',
            )}
          />
          <span className="block text-xs">{step.title}</span>
          <time dateTime={step.at} className="block text-xs text-ink-3 tabular-nums">
            {now && toTheSecond(step.at)}
          </time>
          {step.error !== null && (
            <span className="block font-mono text-[11px] break-words text-ink-3">{step.error}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

/**
 * One handler's line: its everyday label (a plugin's display name) beside its fixed name, its
 * state, its last error (or why it gave up) when it failed, and its tries one by one when it failed
 * or is trying again.
 */
function HandlerItem({ line, now }: { line: HandlerLine; now: Date | undefined }) {
  const label = handlerLabel(line);
  const { words, text, icon: Icon } = handlerStateShown[line.state];
  return (
    <li aria-label={label} className="border-t border-line py-1.5 first:border-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <span className="inline-flex min-w-0 items-baseline gap-1.5">
          <span>{label}</span>
          <span className="font-mono text-xs text-ink-3">{line.name}</span>
        </span>
        <span className={cn('inline-flex items-center gap-1.5 text-right', text)}>
          <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
          {words(line)}
        </span>
      </div>
      {line.state === 'failed' && line.lastError !== null && (
        <p className="mt-1 font-mono text-[11px] break-words text-ink-3">
          {line.gaveUp ? `Gave up: ${line.lastError}` : `Last error: ${line.lastError}`}
        </p>
      )}
      {showsTries(line) && <TryLine line={line} label={label} now={now} />}
    </li>
  );
}

/** The stored event as JSON, folded under "Show the data" until asked for. */
function EventData({ event }: { event: KeptEvent }) {
  const [open, setOpen] = useState(false);
  const dataId = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={dataId}
        onClick={() => {
          setOpen((was) => !was);
        }}
        className="inline-flex items-center gap-1 rounded-ctl text-sm text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-4 transition-transform motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
        Show the data
      </button>
      {open && (
        <pre
          id={dataId}
          className="mt-2 max-h-80 overflow-auto rounded-panel border border-line bg-surface px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-2"
        >
          {storedEventJson(event)}
        </pre>
      )}
    </div>
  );
}

/**
 * The "Event it sent" part's body for an entry whose activity sends one: the event's name with
 * "No longer kept" once it is swept; otherwise its status in plain words, its facts (name, version,
 * saved, kept until, copyable id), one line per handler and its data folded away. `now` is
 * undefined until the viewer's clock is known.
 */
export function EventItSent({
  event,
  now,
}: {
  event: NonNullable<EntryEvent>;
  now: Date | undefined;
}) {
  if (!event.kept) {
    return (
      <Facts>
        <Fact name="Event">
          <span className="font-mono text-xs">{event.name}</span>
        </Fact>
        <div className="border-t border-line py-2">
          <Pill>
            <CircleDashed aria-hidden className="size-3" strokeWidth={2} />
            No longer kept
          </Pill>
          <p className="mt-1.5 text-xs text-ink-2">{noLongerKeptSentence}</p>
        </div>
      </Facts>
    );
  }
  return (
    <div className="space-y-2">
      <Facts>
        <StatusLine status={event.status} />
        <Fact name="Event">
          <span className="font-mono text-xs">{event.name}</span>
        </Fact>
        <Fact name="Version">{event.version}</Fact>
        <Fact name="Saved">
          <time dateTime={event.savedAt}>{now && toTheSecond(event.savedAt)}</time>
        </Fact>
        <Fact name="Kept until">
          {event.keptUntil === null ? (
            'Until it is delivered'
          ) : (
            <time dateTime={event.keptUntil}>{now && toTheSecond(event.keptUntil)}</time>
          )}
        </Fact>
        <Fact name="Event id">
          <EventId id={event.id} />
        </Fact>
      </Facts>
      {event.handlers.length > 0 && (
        <ul
          aria-label="Handlers"
          className="rounded-panel border border-line bg-surface px-3 py-1 text-sm"
        >
          {event.handlers.map((line) => (
            <HandlerItem key={line.name} line={line} now={now} />
          ))}
        </ul>
      )}
      <EventData event={event} />
    </div>
  );
}
