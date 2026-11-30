import { howManyFit } from '@paperstack/ui/lib/fit-in-line';
import type { Document } from './document-list';

/** A tag as a document carries it. */
export type DocumentTag = Document['tags'][number];

/** The sizes, in pixels, a tag line is laid out with, as measured in the browser. */
export interface TagLineSizes {
  /** Each chip's width, in the tags' order. */
  chipWidths: readonly number[];
  /** The line's width. */
  room: number;
  /** The "+n" chip's width. */
  moreWidth: number;
  /** The space between two chips. */
  gap: number;
}

/** What one tag line shows: the chips that fit, then a "+n" chip naming the rest on hover. */
export interface TagLine {
  shown: DocumentTag[];
  more: { label: string; title: string } | null;
}

/**
 * A document's tags on one line that never wraps: every chip when they all fit, otherwise as many
 * as fit with room left for the "+n" chip, whose hover text names the hidden tags. Until the line
 * is measured (`sizes` is `null`, as on the server) every chip shows and the line clips the rest.
 */
export function tagLine(tags: readonly DocumentTag[], sizes: TagLineSizes | null): TagLine {
  const all = { shown: [...tags], more: null };
  if (!sizes) return all;
  const { chipWidths, room, moreWidth, gap } = sizes;
  const count = howManyFit({ widths: chipWidths.slice(0, tags.length), room, moreWidth, gap });
  if (count === tags.length) return all;
  const hidden = tags.slice(count);
  return {
    shown: tags.slice(0, count),
    more: {
      label: `+${String(hidden.length)}`,
      title: hidden.map((tag) => tag.name).join(', '),
    },
  };
}
