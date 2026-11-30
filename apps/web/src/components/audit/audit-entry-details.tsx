'use client';

import { Button } from '@paperstack/ui/components/button';
import { CodeTag } from '@paperstack/ui/components/code-tag';
import { Fact, Facts } from '@paperstack/ui/components/facts';
import { useNow } from '@paperstack/ui/lib/use-now';
import {
  ArrowRight,
  Building2,
  FileText,
  Folder,
  History,
  KeyRound,
  KeySquare,
  ListFilter,
  ListTree,
  type LucideIcon,
  Puzzle,
  ShieldCheck,
  Tag,
  Users,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { type ActivityArea, activityArea, activityTitle } from '@/audit-activities';
import { type ChangeLine, changeLines } from '@/audit-changes';
import {
  type AuditEntry,
  entrySentence,
  entryTitle,
  subjectWord,
  toTheSecond,
  viaText,
} from '@/audit-entry';
import { jumpsFrom } from '@/audit-filter-chips';
import { entryAddress } from '@/audit-log-address';
import type { AuditFilter } from '@/audit-log-filter';
import { createApiClient } from '@/lib/api/client';
import { browserLabel } from '@/browser-label';
import { EventItSent, useEntryEvent } from '@/components/audit/audit-event';
import { DoerAvatar, DoerName } from '@/components/audit/doer-avatar';
import { useInstalledPlugins } from '@/components/audit/use-installed-plugins';
import { type TagColor, tagDotClasses } from '@/tag-colors';

const areaIcons: Record<ActivityArea, LucideIcon> = {
  Documents: FileText,
  Versions: History,
  Folders: Folder,
  Tags: Tag,
  Fields: ListTree,
  People: Users,
  Organization: Building2,
  'Sign-in and passwords': KeyRound,
  'Access tokens': KeySquare,
  Plugins: Puzzle,
};

/** A small heading over one part of the panel. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="mb-1.5 text-xs font-medium tracking-wide text-ink-3 uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A colour's dot before its name, when it is one of the known colours. */
function Dot({ color }: { color: string | undefined }) {
  if (color === undefined || !(color in tagDotClasses)) return null;
  return (
    <span
      aria-hidden
      className={`inline-block size-2.5 rounded-full ${tagDotClasses[color as TagColor]}`}
    />
  );
}

/** One "What changed" value: before → after, or the single value. */
function ChangeValue({ line }: { line: ChangeLine }) {
  if ('value' in line) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Dot color={line.colors?.value} />
        {line.value}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-1.5">
      <span className="inline-flex items-center gap-1.5 text-ink-3 line-through decoration-ink-3/60">
        <Dot color={line.colors?.from} />
        {line.from}
      </span>
      <ArrowRight aria-label="to" className="size-3 text-ink-3" strokeWidth={2} />
      <span className="inline-flex items-center gap-1.5 font-medium">
        <Dot color={line.colors?.to} />
        {line.to}
      </span>
    </span>
  );
}

/**
 * Where a plugin's work came from: "Plugin `auto-tag` · version 1.2.0", the name linking to
 * Settings → Plugins only while the plugin is installed (an uninstalled one's work stays as it was
 * written).
 */
function PluginSource({ name, version }: { name: string; version: string | null }) {
  const installed = useInstalledPlugins(true);
  return (
    <p className="text-sm text-ink-2">
      Plugin{' '}
      <CodeTag
        href={installed?.some((plugin) => plugin.name === name) ? '/settings/plugins' : undefined}
      >
        {name}
      </CodeTag>
      {version !== null && ` · version ${version}`}
    </p>
  );
}

/**
 * Where the entry came from: the server's command line, a plugin, its IP and browser, or
 * PaperStack itself.
 */
function FromWhere({ entry }: { entry: AuditEntry }) {
  if (entry.fromCommandLine) {
    return <p className="text-sm text-ink-2">the server's command line</p>;
  }
  if (entry.doer.kind === 'plugin' && entry.doer.pluginName !== null) {
    return <PluginSource name={entry.doer.pluginName} version={entry.doer.pluginVersion} />;
  }
  if (entry.ip === null && entry.userAgent === null) {
    return <p className="text-sm text-ink-2">Done by PaperStack itself, not from a browser.</p>;
  }
  return (
    <Facts>
      <Fact name="IP address">
        <span className="font-mono">{entry.ip ?? 'Unknown'}</span>
      </Fact>
      {entry.userAgent !== null && (
        <>
          <Fact name="Browser">{browserLabel(entry)}</Fact>
          <div className="border-t border-line py-1.5 text-xs break-all text-ink-3">
            {entry.userAgent}
          </div>
        </>
      )}
    </Facts>
  );
}

/**
 * The entry `id` (one that started others), through the shared browser-side client: undefined
 * while it loads, `null` when it can't be had.
 */
function useStarter(id: string | null) {
  const [starter, setStarter] = useState<AuditEntry | null>();
  useEffect(() => {
    if (id === null) return;
    let current = true;
    void createApiClient()
      .GET('/api/v1/audit-entries/{id}', { params: { path: { id } } })
      .then(({ data }) => data ?? null)
      .catch(() => null)
      .then((found) => {
        if (current) setStarter(found);
      });
    return () => {
      current = false;
    };
  }, [id]);
  return starter;
}

/**
 * "Part of: Maya Okafor emptied the trash", for an entry another started (`starterId`): a link to
 * the starting entry, opening it in the panel (`onOpenEntry`) once it is loaded.
 */
function PartOf({
  starterId,
  onOpenEntry,
}: {
  starterId: string;
  onOpenEntry: (entry: AuditEntry) => void;
}) {
  const starter = useStarter(starterId);
  return (
    <p className="text-sm">
      <span className="text-ink-2">Part of: </span>
      {starter ? (
        <a
          href={entryAddress('/settings/audit-log', starter.id)}
          onClick={(event) => {
            event.preventDefault();
            onOpenEntry(starter);
          }}
          className="font-medium text-accent hover:underline"
        >
          {entrySentence(starter)}
        </a>
      ) : (
        <span className="text-ink-3">
          {starter === null ? 'an entry that can’t be loaded' : 'loading…'}
        </span>
      )}
    </p>
  );
}

/**
 * The panel's ways on from an entry: "Part of: …" for one another started, then buttons setting
 * the audit log's filter (`onJump`): the entries it started, everything by its doer, everything
 * done with its access token, everything about what it happened to.
 */
function EntryJumps({
  entry,
  onJump,
  onOpenEntry,
}: {
  entry: AuditEntry;
  onJump: (filter: AuditFilter) => void;
  onOpenEntry: (entry: AuditEntry) => void;
}) {
  return (
    <div className="space-y-2">
      {entry.causedBy !== null && <PartOf starterId={entry.causedBy} onOpenEntry={onOpenEntry} />}
      <div className="flex flex-col items-start gap-1.5">
        {jumpsFrom(entry).map((jump) => (
          <Button
            key={jump.text}
            size="sm"
            onClick={() => {
              onJump(jump.filter);
            }}
          >
            <ListFilter aria-hidden />
            {jump.text}
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * Everything one audit entry says, for the floating details panel: its activity and what it
 * happened to; when (to the second, in the viewer's clock), who (with the email saved with it and
 * the access token or command line it was made through), the activity in words and as stored, and the thing it
 * happened to; "What changed", before → after; "Event it sent", how the event it sent is being
 * delivered; "From where", the server's command line, the IP, browser and full user agent, or the plugin and its version; then where to go on from it (see
 * {@link EntryJumps}).
 */
export function AuditEntryDetails({
  entry,
  onJump,
  onOpenEntry,
}: {
  entry: AuditEntry;
  onJump: (filter: AuditFilter) => void;
  onOpenEntry: (entry: AuditEntry) => void;
}) {
  const now = useNow();
  const Icon = areaIcons[activityArea(entry.activity)];
  const changes = changeLines(entry);
  const event = useEntryEvent(entry);
  const via = viaText(entry);
  return (
    <div className="space-y-4 pt-2">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-ctl bg-accent/12 text-accent">
          <Icon aria-hidden className="size-5" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <h2 className="text-base leading-snug font-semibold">{entryTitle(entry)}</h2>
          <p className="mt-0.5 truncate text-sm text-ink-2" title={entry.subject.name}>
            {entry.subject.name}
          </p>
        </div>
      </div>

      <Facts>
        <Fact name="When">
          <time dateTime={entry.happenedAt}>{now && toTheSecond(entry.happenedAt)}</time>
        </Fact>
        <Fact name="Who">
          <span className="inline-flex items-center gap-2">
            <DoerAvatar doer={entry.doer} size="sm" />
            <span>
              <DoerName doer={entry.doer} />
              {entry.doer.email !== null && (
                <span className="block text-xs break-all text-ink-3">{entry.doer.email}</span>
              )}
              {via !== null && <span className="block text-xs text-ink-2">{via}</span>}
            </span>
          </span>
        </Fact>
        <Fact name="Activity">
          {activityTitle(entry.activity)}
          <span className="block font-mono text-xs text-ink-3">{entry.activity}</span>
        </Fact>
        <Fact name={subjectWord(entry.subject.kind)}>{entry.subject.name}</Fact>
      </Facts>

      {changes.length > 0 && (
        <Part title="What changed">
          <Facts>
            {changes.map((line) => (
              <Fact key={line.label} name={line.label}>
                <ChangeValue line={line} />
              </Fact>
            ))}
          </Facts>
        </Part>
      )}

      {event && (
        <Part title="Event it sent">
          <EventItSent event={event} now={now} />
        </Part>
      )}

      <Part title="From where">
        <FromWhere entry={entry} />
      </Part>

      <EntryJumps entry={entry} onJump={onJump} onOpenEntry={onOpenEntry} />

      <p className="flex items-center gap-1 border-t border-line pt-3 text-xs text-ink-3">
        <ShieldCheck aria-hidden className="size-3.5" strokeWidth={1.75} />
        Nobody can change or remove an audit entry.
      </p>
    </div>
  );
}
