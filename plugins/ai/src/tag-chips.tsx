// The Tags row of the "AI suggestions" card: each waiting tag suggestion as a chip, in the order
// the `suggestions` call answers them (existing tags first, then new ones), then an "Added:" line
// of the tags accepted and a "Not added:" line of those rejected, struck through. An existing tag
// is a soft-tint chip in its own colour and current name, as the app draws tags; a new tag is a
// dashed, uncoloured chip with a "new" badge. People who may edit the document get a ✓ and a × on
// every chip, though a new tag's ✓ is a lock for someone who may not create tags, with a line
// saying why; and on the "Not added:" line each tag brings its suggestion back to waiting (↺).
// Names are always plain text, never HTML. Styled inline on the app's colour variables, a tag's
// colour (the theme's `--tag-<name>`) mixed into them so light, dark and system mode follow, as
// the app's Tailwind build never sees this file.
import type { CSSProperties, ReactNode } from 'react';

import { back, cross, Icon, padlock, tick } from './icon.js';
import { quiet } from './quiet.js';
import { label } from './suggestion-row.js';
import type { Decisions } from './use-decisions.js';
import type { ShownTag } from './use-suggestions.js';
import { lockedLine } from './use-tag-decisions.js';

/** The 12 colours a tag may have, each drawn from the theme's `--tag-<name>`. */
export const tagColourNames: ReadonlySet<string> = new Set([
  'red',
  'orange',
  'amber',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'purple',
  'pink',
  'gray',
]);

const chip: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.25rem',
  maxWidth: '11rem',
  height: '1.375rem',
  boxSizing: 'border-box',
  padding: '0 0.5rem',
  borderRadius: '999px',
  borderWidth: '1px',
  borderStyle: 'solid',
  fontSize: '0.75rem',
  fontWeight: 500,
};

const chips: CSSProperties = {
  listStyle: 'none',
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.375rem',
  margin: 0,
  padding: 0,
};

export const nameStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

/**
 * A chip's look: a tag (or a field's option) in its colour, a new one with no tag yet dashed and
 * uncoloured.
 */
export function chipStyle(tag: { readonly color: string | null }): CSSProperties {
  if (tag.color === null || !tagColourNames.has(tag.color)) {
    return {
      ...chip,
      borderStyle: 'dashed',
      borderColor: 'var(--ink-3)',
      background: 'var(--surface)',
      color: 'var(--ink-2)',
    };
  }
  const colour = `var(--tag-${tag.color})`;
  const tint = `color-mix(in srgb, ${colour} 16%, var(--surface))`;
  return {
    ...chip,
    borderColor: tint,
    background: tint,
    color: `color-mix(in srgb, ${colour} 70%, var(--ink))`,
  };
}

/** A small round button on a chip, showing only its icon. */
const chipButton: CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  width: '1rem',
  height: '1rem',
  padding: 0,
  borderStyle: 'none',
  borderRadius: '999px',
  background: 'transparent',
  color: 'var(--ink-2)',
  cursor: 'pointer',
  flexShrink: 0,
};

/** A chip's icon button named `name`, doing `onPress`. */
function ChipButton({
  name,
  path,
  decisions,
  onPress,
}: {
  name: string;
  path: string;
  decisions: Decisions;
  onPress: () => Promise<void>;
}) {
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      disabled={decisions.busy}
      onClick={() => void onPress()}
      style={chipButton}
    >
      <Icon path={path} />
    </button>
  );
}

/** What the Tags row is told: the tags answered, and whether and how the person decides. */
interface TagsRowProps {
  readonly tags: readonly ShownTag[];
  readonly canDecide: boolean;
  readonly decisions: Decisions;
}

/** One waiting tag suggestion's chip, with ✓ and × for people who may edit the document. */
function TagChip({ tag, canDecide, decisions }: Omit<TagsRowProps, 'tags'> & { tag: ShownTag }) {
  return (
    <li title={tag.name} style={chipStyle(tag)}>
      <span style={nameStyle}>{tag.name}</span>
      {tag.new && (
        <span
          style={{
            fontSize: '0.625rem',
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.025em',
            color: 'var(--accent)',
          }}
        >
          new
        </span>
      )}
      {canDecide && tag.new && !decisions.canCreateTags && (
        <span title={lockedLine} style={{ display: 'grid', color: 'var(--ink-3)' }}>
          <Icon path={padlock} name="Locked" />
        </span>
      )}
      {canDecide && (!tag.new || decisions.canCreateTags) && (
        <ChipButton
          name={`Accept tag ${tag.name}`}
          path={tick}
          decisions={decisions}
          onPress={() => decisions.acceptTag(tag)}
        />
      )}
      {canDecide && (
        <ChipButton
          name={`Reject tag ${tag.name}`}
          path={cross}
          decisions={decisions}
          onPress={() => decisions.rejectTag(tag)}
        />
      )}
    </li>
  );
}

/** A line of decided tags, "Added:" or "Not added:", naming `children` beside its label. */
function DecidedLine({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={name}
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.375rem' }}
    >
      <span style={quiet}>{name}:</span>
      {children}
    </div>
  );
}

/** A rejected tag on the "Not added:" line: struck through, bringing it back for editors. */
function NotAdded({ tag, canDecide, decisions }: Omit<TagsRowProps, 'tags'> & { tag: ShownTag }) {
  const struck = (
    <del style={{ ...nameStyle, fontSize: '0.75rem', color: 'var(--ink-3)' }}>{tag.name}</del>
  );
  if (!canDecide) return struck;
  const name = `Bring back tag ${tag.name}`;
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      disabled={decisions.busy}
      onClick={() => void decisions.bringBack(tag)}
      style={{
        ...chipButton,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.25rem',
        width: 'auto',
        maxWidth: '11rem',
        color: 'var(--ink-3)',
      }}
    >
      {struck}
      <Icon path={back} />
    </button>
  );
}

/**
 * The card's Tags row: the waiting chips, then the "Added:" and "Not added:" lines; nothing when
 * no tag was suggested.
 */
export function TagsRow({ tags, canDecide, decisions }: TagsRowProps) {
  if (tags.length === 0) return null;
  const waiting = tags.filter((tag) => tag.state === 'suggested');
  const added = tags.filter((tag) => tag.state === 'accepted');
  const rejected = tags.filter((tag) => tag.state === 'rejected');
  return (
    <li
      aria-label="Tags"
      style={{ padding: '0.625rem 0.75rem', borderTop: '1px solid var(--line)' }}
    >
      <span style={label}>Tags</span>
      <div style={{ display: 'grid', gap: '0.375rem', marginTop: '0.375rem' }}>
        {waiting.length > 0 && (
          <ul aria-label="Suggested tags" style={chips}>
            {waiting.map((tag) => (
              <TagChip key={tag.id} tag={tag} canDecide={canDecide} decisions={decisions} />
            ))}
          </ul>
        )}
        {canDecide && !decisions.canCreateTags && waiting.some((tag) => tag.new) && (
          <span style={quiet}>{lockedLine}</span>
        )}
        {added.length > 0 && (
          <DecidedLine name="Added">
            {added.map((tag) => (
              <span key={tag.id} title={tag.name} style={chipStyle(tag)}>
                <span style={nameStyle}>{tag.name}</span>
              </span>
            ))}
          </DecidedLine>
        )}
        {rejected.length > 0 && (
          <DecidedLine name="Not added">
            {rejected.map((tag) => (
              <NotAdded key={tag.id} tag={tag} canDecide={canDecide} decisions={decisions} />
            ))}
          </DecidedLine>
        )}
      </div>
    </li>
  );
}
