import { activityMenu, activityTitle } from '@/audit-activities';
import {
  type AuditEntry,
  entrySentence,
  pluginDoer,
  pluginOfDoer,
  subjectWord,
  tokenLabel,
} from '@/audit-entry';
import { type AuditFilter, datesLabel, noFilter, tidyFilter } from '@/audit-log-filter';

/**
 * What the chips name the filters' ids by, learned from the entries the page has seen: each
 * person by the name an entry saved for them (each plugin, as `plugin:<name>`, by its display
 * name), each thing by its kind and name ("Document: Lease
 * 2026.pdf"), each starting entry as a sentence ("Sara Hill emptied the trash"), each access
 * token by the name and hint an entry saved for it ("Backup script (pst_…a1b2)").
 */
export interface KnownNames {
  doers: ReadonlyMap<string, string>;
  subjects: ReadonlyMap<string, string>;
  starters: ReadonlyMap<string, string>;
  tokens: ReadonlyMap<string, string>;
}

/**
 * The names `entries` give the filters' ids, plus `pickedDoers` (people's ids and names known
 * otherwise: picked in the Person menu, or found by the page for a `doer` filter); a later entry's
 * name gives way to an earlier one's (newest first).
 */
export function namesIn(
  entries: readonly AuditEntry[],
  pickedDoers: Readonly<Record<string, string>> = {},
): KnownNames {
  const newestFirst = [...entries].reverse();
  return {
    doers: new Map([
      ...newestFirst.flatMap(({ doer }) => {
        const id =
          doer.kind === 'plugin' && doer.pluginName !== null
            ? pluginDoer(doer.pluginName)
            : doer.userId;
        return id === null || doer.name === null ? [] : [[id, doer.name] as const];
      }),
      ...Object.entries(pickedDoers),
    ]),
    subjects: new Map(
      newestFirst.map(({ subject }) => [
        subject.id,
        `${subjectWord(subject.kind)}: ${subject.name}`,
      ]),
    ),
    starters: new Map(newestFirst.map((entry) => [entry.id, entrySentence(entry)])),
    tokens: new Map(
      newestFirst.flatMap(({ accessToken }) =>
        accessToken === null ? [] : [[accessToken.id, tokenLabel(accessToken)] as const],
      ),
    ),
  };
}

/** One chosen filter as a chip: its words, and the filters left once its × takes it out. */
export interface FilterChip {
  key: string;
  text: string;
  without: AuditFilter;
}

const fixedDoerNames: Readonly<Record<string, string>> = {
  me: 'Me',
  system: 'System',
  not_signed_in: 'Not signed in',
};

/** The Activity filter's chips: a whole area ticked as one ("Folders (all)"), else one per activity. */
function activityChips(filter: AuditFilter): FilterChip[] {
  const ticked = new Set(filter.activities);
  const without = (names: readonly string[]) => ({
    ...filter,
    activities: filter.activities.filter((name) => !names.includes(name)),
  });
  return activityMenu.flatMap(({ area, activities }) => {
    const names = activities.map(({ name }) => name);
    if (names.every((name) => ticked.has(name))) {
      return [{ key: `area:${area}`, text: `Activity: ${area} (all)`, without: without(names) }];
    }
    return filter.activities
      .filter((name) => names.includes(name))
      .map((name) => ({
        key: `activity:${name}`,
        text: `Activity: ${activityTitle(name)}`,
        without: without([name]),
      }));
  });
}

/**
 * Each chosen filter of `filter` as a chip, in the filter bar's order: Person, each activity,
 * Dates (a period named while it matches `today`), then the subject, the starting entry and the
 * access token, named by `names` (or in general words when the page has seen no entry for them).
 */
export function filterChips(
  filter: AuditFilter,
  names: KnownNames,
  today: string | undefined,
): FilterChip[] {
  const { doer, from, to, subject, causedBy, ...rest } = filter;
  const chips: FilterChip[] = [];
  if (doer !== undefined) {
    const plugin = pluginOfDoer(doer);
    const name = fixedDoerNames[doer] ?? names.doers.get(doer) ?? plugin ?? 'someone';
    chips.push({
      key: 'doer',
      text: plugin === undefined ? `Person: ${name}` : `Done by plugin: ${name}`,
      without: { ...rest, from, to, subject, causedBy },
    });
  }
  chips.push(...activityChips(filter));
  const dates = datesLabel(filter, today);
  if (dates !== undefined) {
    chips.push({
      key: 'dates',
      text: `Dates: ${dates}`,
      without: { ...rest, doer, subject, causedBy },
    });
  }
  if (subject !== undefined) {
    chips.push({
      key: 'subject',
      text: names.subjects.get(subject) ?? 'About one thing',
      without: { ...rest, doer, from, to, causedBy },
    });
  }
  if (causedBy !== undefined) {
    const starter = names.starters.get(causedBy);
    chips.push({
      key: 'causedBy',
      text: starter === undefined ? 'Part of another entry' : `Part of: ${starter}`,
      without: { ...rest, doer, from, to, subject },
    });
  }
  if (filter.accessToken !== undefined) {
    const token = names.tokens.get(filter.accessToken);
    chips.push({
      key: 'accessToken',
      text: token === undefined ? 'Done with one access token' : `Token: ${token}`,
      without: { ...filter, accessToken: undefined },
    });
  }
  return chips.map((chip) => ({ ...chip, without: tidyFilter(chip.without) }));
}

/** A button of the details panel that sets the audit log's filter to `filter`. */
export interface Jump {
  text: string;
  filter: AuditFilter;
}

const doerJumps = {
  person: 'Everything by this person',
  system: 'Everything by System',
  not_signed_in: 'Everything by someone not signed in',
  plugin: 'Everything by this plugin',
} as const satisfies Record<AuditEntry['doer']['kind'], string>;

/** The `doer` filter naming `doer`, if it can be named. */
function doerFilterOf(doer: AuditEntry['doer']): string | null {
  if (doer.kind === 'person') return doer.userId;
  if (doer.kind === 'plugin') return doer.pluginName === null ? null : pluginDoer(doer.pluginName);
  return doer.kind;
}

/**
 * Where an entry's details panel can jump: the entries it started (when it started any), everything
 * by its doer, everything done with the access token it was made through (when it was), and
 * everything about what it happened to ("this document", "the organization").
 */
export function jumpsFrom(entry: AuditEntry): Jump[] {
  const { doer, subject, startedCount } = entry;
  const jumps: Jump[] = [];
  if (startedCount > 0) {
    const entries = startedCount === 1 ? 'entry' : 'entries';
    jumps.push({
      text: `Show the ${String(startedCount)} ${entries} this started`,
      filter: { ...noFilter, causedBy: entry.id },
    });
  }
  const doerFilter = doerFilterOf(doer);
  if (doerFilter !== null) {
    jumps.push({ text: doerJumps[doer.kind], filter: { ...noFilter, doer: doerFilter } });
  }
  if (entry.accessToken !== null) {
    jumps.push({
      text: 'Show everything done with this token',
      filter: { ...noFilter, accessToken: entry.accessToken.id },
    });
  }
  // A plugin is named by its fixed name, not an id, so the audit log can't be filtered by it.
  if (subject.id !== '' && subject.kind !== 'plugin') {
    const what =
      subject.kind === 'organization'
        ? 'the organization'
        : `this ${subjectWord(subject.kind).toLowerCase()}`;
    jumps.push({ text: `Everything about ${what}`, filter: { ...noFilter, subject: subject.id } });
  }
  return jumps;
}
