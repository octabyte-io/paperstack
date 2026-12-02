'use client';

import { useState } from 'react';
import { typeIcons } from '@/components/documents/document-type-icons';
import { useReducedMotion } from '@/components/use-media-query';
import { typeName } from '@/document-format';
import type { Document } from '@/document-list';

/** A row's select box, for someone who may edit: whether it is selected, and whether anything is. */
export type RowSelect = { selected: boolean; selecting: boolean; onToggle: () => void };

/** The type icon of `document`, sized by `size`; `fade` hides it under a loaded thumbnail. */
function TypeIcon({
  document,
  fade = '',
  size = 'size-5',
}: {
  document: Document;
  fade?: string;
  size?: string;
}) {
  const { icon: Icon, color } = typeIcons[typeName(document.mimeType)];
  return (
    <span aria-hidden className={`grid place-items-center ${fade}`}>
      <Icon className={`${size} shrink-0 ${color}`} strokeWidth={1.75} />
    </span>
  );
}

/**
 * The thumbnail over the type icon (sized by `iconSize`), which holds the tile until the picture has
 * loaded (and stays if it never does). The picture then fades in over about half a second; no fade
 * with Reduce motion.
 */
function Thumbnail({
  document,
  url,
  iconSize,
}: {
  document: Document;
  url: string;
  iconSize?: string | undefined;
}) {
  const reduceMotion = useReducedMotion();
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const shown = loadedUrl === url;
  const fade = reduceMotion ? '' : 'transition-opacity duration-500 ease-out';
  return (
    <>
      <TypeIcon
        document={document}
        size={iconSize}
        fade={`${fade} ${shown ? 'opacity-0' : 'opacity-100'}`}
      />
      {/* A plain image: the thumbnail is already small and the browser caches it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        draggable={false}
        // An image that loaded (say from the cache) before the page became interactive fired its load unheard.
        ref={(img) => {
          if (img?.complete && img.naturalWidth > 0) setLoadedUrl(url);
        }}
        onLoad={() => {
          setLoadedUrl(url);
        }}
        className={`absolute inset-0 size-full object-contain page-dim ${fade} ${shown ? 'opacity-100' : 'opacity-0'}`}
      />
    </>
  );
}

/**
 * The 32 x 40 tile with a document's thumbnail (solid content with a thin edge, white pages dimmed
 * a little in dark mode), its shape kept with plain space around it. The type icon holds the tile
 * while the thumbnail is being made, after a failure and for a type that never gets one. The tile
 * never changes size, so the row never moves, and it reaches a little into the row's padding, so
 * rows keep the height they had with a bare icon.
 */
function Tile({ document }: { document: Document }) {
  return (
    <span
      data-page-tile
      className="relative -my-1 grid h-10 w-8 shrink-0 place-items-center overflow-hidden rounded-tile bg-surface-2 ring-1 ring-line"
    >
      <FirstPage document={document} iconSize="size-5" />
    </span>
  );
}

/**
 * The first page of `document` filling its box (a positioned parent): its thumbnail, or its type
 * icon (sized by `iconSize`) while there is none, after a failure and for a type that never gets one.
 */
export function FirstPage({ document, iconSize }: { document: Document; iconSize: string }) {
  return document.thumbnailUrl === null ? (
    <TypeIcon document={document} size={iconSize} />
  ) : (
    <Thumbnail document={document} url={document.thumbnailUrl} iconSize={iconSize} />
  );
}

/**
 * A document row's page tile and, for someone who may edit, the box that selects the row on the
 * tile's corner: shown on hover or focus from `md` up and on every row once anything is selected.
 * On phones the whole tile is the box's label, so tapping the tile selects the row. Its click never
 * reaches the row.
 */
export function PageTile({
  document,
  select,
}: {
  document: Document;
  select: RowSelect | undefined;
}) {
  if (!select) return <Tile document={document} />;
  return (
    <label
      className="relative shrink-0 cursor-pointer"
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      <Tile document={document} />
      <input
        type="checkbox"
        aria-label={`Select ${document.title}`}
        checked={select.selected}
        onChange={select.onToggle}
        className={`absolute -top-1.5 -left-1.5 size-4 cursor-pointer rounded accent-accent shadow ${select.selecting ? '' : 'opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100'}`}
      />
    </label>
  );
}
