import { type AuditEntry, tokenHint, toTheSecond } from '@/audit-entry';
import { fieldTypeChoices } from '@/field-list';
import { type FolderLevel, levelWords } from '@/levels';
import { queueName } from '@/queue-words';
import { type Role, roleFacts } from '@/roles';

/**
 * One line of an entry's "What changed": a value before → after (`from`, `to`), or a single
 * `value`, in words. A colour's line also carries the colours' stored names, for their dots.
 */
export type ChangeLine = { label: string } & (
  | { from: string; to: string; colors?: { from: string; to: string } }
  | { value: string; colors?: { value: string } }
);

/** What `changeLines` reads of an entry. */
type Entry = Pick<AuditEntry, 'activity' | 'subject' | 'details'>;

/** Any stored value in plain words: none as "Empty", yes/no, a list with commas. */
function words(value: unknown): string {
  if (value === null || value === undefined) return 'Empty';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length === 0 ? 'None' : value.map(words).join(', ');
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

const capitalized = (value: unknown) => {
  const text = words(value);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** A list of people with their levels, as a limited document's entries store it, in words. */
function peopleWords(value: unknown): string {
  const people = value as readonly { person: string; level: FolderLevel }[];
  if (people.length === 0) return 'Nobody';
  return people.map(({ person, level }) => `${person} (${levelWords[level]})`).join(', ');
}

/**
 * Who a move took off limited documents, in words: a document's own move stores the names, a
 * folder's the names per document inside it.
 */
function trimmedWords(value: unknown): string {
  const trimmed = value as readonly (string | { document: string; people: string[] })[];
  return trimmed
    .map((item) =>
      typeof item === 'string' ? item : `${item.document}: ${item.people.join(', ')}`,
    )
    .join(trimmed.some((item) => typeof item !== 'string') ? '; ' : ', ');
}

/** How one kind of detail is shown: its label (which may depend on the entry) and its words. */
interface DetailWords {
  label: string | ((entry: Entry) => string);
  shown?: (value: unknown) => string;
  /** A colour: its line carries the stored names too. */
  color?: true;
  /** Left out when its value is an empty list (a bulk change that added no tags). */
  skipEmpty?: true;
  /** Never shown: kept for the record only (a person's id beside their name). */
  hidden?: true;
}

/** Each detail the api stores, by its key, in words. */
const detailWords: Record<string, DetailWords> = {
  title: { label: 'Title' },
  fileName: { label: 'File name' },
  description: { label: 'Description', shown: capitalized },
  // A folder's own entries name the folder it sits in; a document's, the folder it is in.
  folder: {
    label: ({ subject }) => (subject.kind === 'folder' ? 'Inside' : 'Folder'),
    shown: (value) => (value === null ? 'Top level' : words(value)),
  },
  tag: { label: 'Tag' },
  person: { label: 'Person' },
  userId: { label: 'User', hidden: true },
  // A limited document's people: who it was limited to, or who was on it before it followed its
  // folder again.
  people: {
    label: ({ activity }) =>
      activity === 'document.access_followed' ? 'Had access' : 'People with access',
    shown: peopleWords,
  },
  trimmed: { label: 'Lost access', shown: trimmedWords },
  // A person's level on a folder or a document, or the Default level everyone else gets.
  level: {
    label: ({ activity }) =>
      activity === 'organization.default_level_changed' ? 'Default level' : 'Level',
    shown: (value) => levelWords[value as FolderLevel],
  },
  field: { label: 'Field' },
  value: { label: 'Value' },
  added: { label: 'Tags added', skipEmpty: true },
  removed: { label: 'Tags taken off', skipEmpty: true },
  version: { label: 'Version' },
  restoredFrom: { label: 'Restored from', shown: (value) => `Version ${words(value)}` },
  // Plugin text handed in: whether it was shortened to the length kept.
  cut: { label: 'Shortened to fit' },
  // A version's file text: read (perhaps with no words), or given up on for good.
  state: { label: 'Words', shown: (value) => (value === 'failed' ? 'Couldn’t be read' : 'Read') },
  name: { label: 'Name' },
  slug: { label: 'Slug' },
  color: { label: 'Colour', shown: capitalized, color: true },
  place: { label: 'Place in the order' },
  allowMultiple: { label: 'Allows several people' },
  type: {
    label: 'Type',
    shown: (value) =>
      fieldTypeChoices.find(({ type }) => type === value)?.label ?? capitalized(value),
  },
  email: {
    label: ({ activity }) => (activity === 'user.sign_in_failed' ? 'Email typed' : 'Email'),
  },
  role: { label: 'Role', shown: (value) => roleFacts(value as Role).name },
  browsers: {
    label: 'Signed out',
    shown: (value) => (value === 'all' ? 'All other browsers' : 'One other browser'),
  },
  // An access token's: the last 4 characters naming it, what it may be used for, when it ends.
  hint: { label: 'Hint', shown: (value) => tokenHint(words(value)) },
  scopes: { label: 'Scopes' },
  expiresAt: { label: 'Expires', shown: (value) => toTheSecond(words(value)) },
  // A plugin's: the scopes approved when it was turned on (or every one after some were added or
  // dropped), and how its clean-up step went when it was turned off.
  scopesAdded: { label: 'Scopes added' },
  scopesDropped: { label: 'Scopes dropped' },
  approvedScopes: { label: 'Scopes approved' },
  cleanUpFailed: { label: 'Clean-up step failed' },
  cleanUpProblem: { label: 'Why' },
  heldOff: { label: 'Held off, so no clean-up step ran' },
  // The running plugins that needed it, held off by turning it off, by their display names then.
  heldOffDependents: {
    label: 'Held off plugins that need it',
    shown: (value) =>
      (value as readonly { displayName: string }[])
        .map(({ displayName }) => displayName)
        .join(', '),
  },
  // What became of a plugin's own data when it was uninstalled.
  data: {
    label: 'Its data',
    shown: (value) => uninstalledDataWords[String(value)] ?? words(value),
  },
  // Whether an install picked up the data kept from an earlier one, and how many records a later
  // delete of kept data removed.
  keptData: { label: 'Kept data picked up' },
  records: { label: 'Records deleted' },
  // A plugin command clicked: its key, and its button's words then. A job run stopped: its job's
  // key and label then, and the run's id. A run's failed items tried again: the same, the old
  // run's id, and how many items the new run has.
  // A plugin call run on a document: the plugin's fixed name and its display name then, and the
  // call's key and its words then. A plugin list action: the same, its key and words, its job's
  // key, its run's id and how many documents it was started on.
  command: { label: 'Command key' },
  plugin: { label: 'Plugin key' },
  pluginName: { label: 'Plugin' },
  call: { label: 'Call key' },
  action: { label: 'List action key' },
  label: {
    label: ({ activity }) => {
      if (activity === 'plugin.command_run') return 'Command';
      if (activity === 'plugin.list_action_run') return 'List action';
      return activity === 'plugin.call_run' ? 'Call' : 'Job';
    },
  },
  job: { label: 'Job key' },
  run: {
    label: ({ activity }) =>
      activity === 'plugin.failed_items_retried' ? 'Run tried again' : 'Run',
  },
  items: { label: 'Items tried again' },
  // Retry all failed on Settings → System: the queue, and how many it retried and skipped (no
  // longer failed, or deliveries for a plugin that isn't on).
  queue: { label: 'Queue', shown: (value) => queueName(String(value)) ?? words(value) },
  retried: { label: 'Retried' },
  skipped: { label: 'Skipped' },
  // A failed event delivery retried: the event's id and name, its handler and its document's id.
  event: { label: 'Event' },
  eventName: { label: 'Event name' },
  handler: { label: 'Handler' },
  document: { label: 'Document' },
  documents: { label: 'Documents' },
};

/** An uninstalled plugin's data, as its entry stores it, in words. */
const uninstalledDataWords: Record<string, string> = {
  kept: 'Kept',
  deleted: 'Deleted for good',
  none: 'None, it kept no data',
};

/** Whether a stored detail is a value before → after (`{ from, to }`). */
function isChange(value: unknown): value is { from: unknown; to: unknown } {
  return typeof value === 'object' && value !== null && 'from' in value && 'to' in value;
}

/** A plugin setting's stored value in words, `null` being its default. */
const settingWords = (value: unknown) => (value === null ? 'Default' : words(value));

/**
 * A plugin settings change's lines: each changed setting by the label it had then, its stored
 * value before → after, or for a secret only whether it was set, replaced or cleared ("API key:
 * set"), as the entry never holds any part of a secret.
 */
function settingLines(details: Entry['details']): ChangeLine[] {
  return Object.values(details).flatMap((stored): ChangeLine[] => {
    const { label, change } = (stored ?? {}) as { label?: unknown; change?: unknown };
    const named = typeof label === 'string' ? label : '';
    if (typeof change === 'string') return [{ label: named, value: change }];
    if (!isChange(stored)) return [];
    return [
      {
        label: named,
        from: settingWords(stored.from),
        to: settingWords(stored.to),
      },
    ];
  });
}

/**
 * An entry's details as the "What changed" lines of its panel, in the order they were stored:
 * each changed value before → after (old title → new title, old folder → new folder, old role →
 * new role, a plugin's old version → new), and each other fact as one value. A detail without words of its own still shows,
 * under its stored name.
 */
export function changeLines(entry: Entry): ChangeLine[] {
  if (entry.activity === 'plugin.settings_changed') return settingLines(entry.details);
  // A plugin's new version stores just the versions before → after.
  const details = isChange(entry.details) ? { version: entry.details } : entry.details;
  return Object.entries(details).flatMap(([key, stored]): ChangeLine[] => {
    const known = detailWords[key];
    if (known?.hidden) return [];
    const label = typeof known?.label === 'function' ? known.label(entry) : (known?.label ?? key);
    const shown = known?.shown ?? words;
    if (isChange(stored)) {
      const line = { label, from: shown(stored.from), to: shown(stored.to) };
      return [
        known?.color
          ? { ...line, colors: { from: words(stored.from), to: words(stored.to) } }
          : line,
      ];
    }
    if (known?.skipEmpty && Array.isArray(stored) && stored.length === 0) return [];
    const line = { label, value: shown(stored) };
    return [known?.color ? { ...line, colors: { value: words(stored) } } : line];
  });
}
