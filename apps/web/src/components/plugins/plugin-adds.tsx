import { Pill } from '@paperstack/ui/components/pill';
import type { Plugin } from '@/plugin-list';
import { DetailsPart } from './details-part';

type Addition = Plugin['adds'][number];

/** Where each extension point sits in PaperStack. */
const placeWords: Record<Addition['point'], string> = {
  'document.toolbar': 'Document toolbar',
  'document.actions': 'Document actions menu',
  'document.sections': 'Document details panel',
  'document.tabs': 'Document details tab',
  'document.facts': 'Document facts',
  'document.list.actions': 'Documents list selection bar',
  'document.row-menu': 'Documents list row menu',
  'settings.sections': 'Its page in Settings → Plugins',
};

/** Each level on a document, as people read it. */
const levelWords: Record<NonNullable<Addition['level']>, string> = {
  view: 'View',
  download: 'Download',
  delete: 'Delete',
  edit: 'Edit',
};

/**
 * Who sees an entry: the lowest role its call (or `needs`) lets through and, unless it is about no
 * document, the level it needs on the document, such as "Members and up, with Edit on the document".
 */
const whoSees = ({ seenFrom, level }: Addition) =>
  level === null
    ? seenWords[seenFrom]
    : `${seenWords[seenFrom]}, with ${levelWords[level]} on the document`;

/** The lowest role an entry's call lets through, in words. */
const seenWords: Record<Addition['seenFrom'], string> = {
  viewer: 'Everyone',
  member: 'Members and up',
  admin: 'Owner and Admins',
};

/**
 * What a plugin adds to PaperStack, on its page (ADR 0101, ADR 0111): each entry at every extension
 * point with where it sits and who sees it, as the api works it out from the entry's call or a list
 * action's `needs`, then the fixed line that none shows on limited documents. Nothing when it adds
 * nothing.
 */
export function PluginAdds({ adds }: { adds: readonly Addition[] }) {
  if (adds.length === 0) return null;
  return (
    <DetailsPart title="Adds to PaperStack">
      <ul className="space-y-1.5 text-sm">
        {adds.map((addition) => (
          <li
            key={`${addition.point} ${addition.key}`}
            className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1"
          >
            <span className="min-w-0">
              <span className="block break-words">{addition.label}</span>
              <span className="block text-xs text-ink-3">{placeWords[addition.point]}</span>
            </span>
            <Pill>{whoSees(addition)}</Pill>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-3">Not shown on limited documents</p>
    </DetailsPart>
  );
}
