'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { TagChip } from '@/components/tags/tag-chip';
import { type DocumentTag, type TagLineSizes, tagLine } from '@/tag-line';

/** The neutral outlined "+n" chip standing for the tags that don't fit. */
function MoreChip({ label, title }: { label: string; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex h-5.5 shrink-0 items-center rounded-full border border-line px-1.5 text-xs font-medium text-ink-2"
    >
      {label}
    </span>
  );
}

/**
 * A document's tags as chips on one line that never wraps: as many as fit, then "+n" naming the
 * rest on hover. An invisible copy of every chip is measured to decide, again whenever the line's
 * width changes, so phones simply show fewer. No tags shows nothing. With `onFilterBy`, a click on
 * a chip filters the documents list by its tag.
 */
export function TagLine({
  tags,
  className,
  onFilterBy,
}: {
  tags: DocumentTag[];
  className?: string;
  /** Makes each shown chip a button filtering by its tag (its click goes no further). */
  onFilterBy?: ((tag: DocumentTag) => void) | undefined;
}) {
  const line = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState<TagLineSizes | null>(null);

  useLayoutEffect(() => {
    const box = line.current;
    const measured = copy.current;
    if (!box || !measured) return;
    const measure = () => {
      const chips = Array.from(measured.children, (chip) => (chip as HTMLElement).offsetWidth);
      const moreWidth = chips.pop() ?? 0;
      const gap = Number.parseFloat(getComputedStyle(box).columnGap);
      setSizes({
        chipWidths: chips,
        room: box.clientWidth,
        moreWidth,
        gap: Number.isNaN(gap) ? 0 : gap,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, [tags]);

  if (tags.length === 0) return null;
  const { shown, more } = tagLine(tags, sizes);
  return (
    <div
      ref={line}
      className={`relative flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden ${className ?? ''}`}
    >
      <div
        ref={copy}
        aria-hidden
        className="pointer-events-none invisible absolute top-0 left-0 flex w-max gap-1"
      >
        {tags.map((tag) => (
          <TagChip key={tag.id} name={tag.name} color={tag.color} />
        ))}
        <MoreChip label={`+${String(tags.length)}`} />
      </div>
      {shown.map((tag) =>
        onFilterBy ? (
          <button
            key={tag.id}
            type="button"
            aria-label={`Filter by ${tag.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onFilterBy(tag);
            }}
            className="shrink-0 rounded-full outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-accent/50 dark:hover:brightness-125"
          >
            <TagChip name={tag.name} color={tag.color} />
          </button>
        ) : (
          <TagChip key={tag.id} name={tag.name} color={tag.color} />
        ),
      )}
      {more && <MoreChip label={more.label} title={more.title} />}
    </div>
  );
}
