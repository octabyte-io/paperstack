'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { TagDot } from '@/components/tags/tag-chip';
import type { DocumentTag } from '@/tag-line';

/**
 * One tag offered in a typing box's list: its color dot and name. Hovering makes it the `active`
 * one (`onActive`); a click picks it (`onPick`) without taking the focus from the box.
 */
function TagOption({
  tag,
  id,
  active,
  onActive,
  onPick,
}: {
  tag: DocumentTag;
  id: string;
  active: boolean;
  onActive: () => void;
  onPick: (tag: DocumentTag) => void;
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      onMouseDown={(event) => {
        event.preventDefault(); // Keeps the box focused.
      }}
      onMouseEnter={onActive}
      onClick={() => {
        onPick(tag);
      }}
      className={cn(
        'flex cursor-pointer items-center gap-2.5 rounded-ctl px-2.5 py-1.5',
        active && 'bg-hover',
      )}
    >
      <TagDot color={tag.color} />
      <span className="min-w-0 truncate" title={tag.name}>
        {tag.name}
      </span>
    </li>
  );
}

/**
 * The tags offered in a typing box's list, in order, each as a {@link TagOption} with the id
 * `optionId` gives its place; the one at `active` is highlighted and hovering one moves there.
 */
export function TagOptions({
  tags,
  active,
  optionId,
  onActive,
  onPick,
}: {
  tags: readonly DocumentTag[];
  active: number;
  optionId: (index: number) => string;
  onActive: (index: number) => void;
  onPick: (tag: DocumentTag) => void;
}) {
  return tags.map((tag, index) => (
    <TagOption
      key={tag.id}
      tag={tag}
      id={optionId(index)}
      active={index === active}
      onActive={() => {
        onActive(index);
      }}
      onPick={onPick}
    />
  ));
}
