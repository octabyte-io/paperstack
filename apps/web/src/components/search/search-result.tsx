'use client';

import { Pill } from '@paperstack/ui/components/pill';
import { useId } from 'react';
import {
  DocumentTitleLink,
  DownloadLink,
  openedBy,
  PreviewButton,
  UploadedAt,
  VersionPill,
} from '@/components/documents/document-row';
import { PageTile } from '@/components/documents/page-tile';
import { LimitedTag } from '@/components/folders/limited-mark';
import { MarkedText } from '@/components/search/marked-text';
import { usePhone } from '@/components/use-phone';
import { formatSize, typeName } from '@/document-format';
import type { Document } from '@/document-list';
import type { components } from '@/lib/api/schema.gen';

/** One search result: a document, with quotes of its file text when the text matched. */
export type SearchResultItem = components['schemas']['SearchResult'];

/** The most quotes shown on a phone; a computer shows every quote the api sends (up to 3). */
const phoneQuotes = 2;

/**
 * The quotes of the file text, each on its own line with a thin rule on its left and "…" where text
 * was left out before or after it, its matched parts bold. Parts are drawn as plain text, so a
 * `<b>` or `<script>` in the file shows as letters. Phones show the first two only; the third is
 * also hidden by CSS so the page drawn on the server doesn't show it before the screen is known.
 */
function Quotes({ snippet }: { snippet: NonNullable<SearchResultItem['snippet']> }) {
  const phone = usePhone();
  return (
    <div className="mt-2 space-y-1">
      {snippet.slice(0, phone ? phoneQuotes : undefined).map((quote, index) => (
        <blockquote
          key={index}
          className={`border-l-2 border-line pl-3 text-sm leading-snug break-words text-ink-2 ${index >= phoneQuotes ? 'max-md:hidden' : ''}`}
        >
          {quote.cutBefore && '… '}
          {quote.parts.map((part, at) =>
            part.match ? (
              <strong key={at} className="font-bold">
                {part.text}
              </strong>
            ) : (
              part.text
            ),
          )}
          {quote.cutAfter && ' …'}
        </blockquote>
      ))}
    </div>
  );
}

/**
 * Why a result found only by its name or description matched: a small "Found in the name" note,
 * then the description with the matched words bold, or a faint "No description".
 */
function FoundInTheName({ description, words }: { description: string; words: string }) {
  return (
    <p className="mt-2 line-clamp-2 text-sm text-ink-2">
      <Pill>Found in the name</Pill>{' '}
      {description === '' ? (
        <span className="text-ink-3">No description</span>
      ) : (
        <span>
          <MarkedText text={description} words={words} />
        </span>
      )}
    </p>
  );
}

/**
 * Why a result whose file text matched shows no quotes: the text matched only past the part the
 * api quotes.
 */
function FoundInTheText() {
  return (
    <p className="mt-2">
      <Pill>Found in the file text</Pill>
    </p>
  );
}

/**
 * One result of the search words `words`, as a web search engine shows it: the name (normal text
 * colour, the matched words bold), a line of facts (type · size · uploaded by · uploaded), where
 * the document sits (`place`), then the quotes of its file text when the text matched ("Found in
 * the file text" when it matched past the quoted part), or else "Found in the name" with its
 * description. Its name links to the document page. Clicking it elsewhere, or Enter on it, calls
 * `onOpen`; a
 * double-click or its eye icon calls `onPreview`; with `canDownload`, its download icon
 * downloads the file. The `open` result (shown in the details panel) stays
 * highlighted.
 */
export function SearchResultBlock({
  result,
  words,
  place,
  open,
  onOpen,
  onPreview,
  canDownload,
}: {
  result: SearchResultItem;
  words: string;
  place: string;
  open: boolean;
  onOpen: (document: Document) => void;
  onPreview?: ((document: Document) => void) | undefined;
  /** Whether the role and the result's level allow downloading it. */
  canDownload: boolean;
}) {
  const nameId = useId();
  return (
    <li
      tabIndex={0}
      aria-labelledby={nameId}
      data-document={result.id}
      {...openedBy(result, onOpen, onPreview)}
      className={`group flex cursor-pointer gap-3 border-b border-line px-4 py-4 outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-inset sm:px-5 ${open ? 'bg-selected' : 'hover:bg-hover'}`}
    >
      <PageTile document={result} select={undefined} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id={nameId} className="truncate text-base font-medium" title={result.title}>
            <DocumentTitleLink id={result.id}>
              <MarkedText text={result.title} words={words} />
            </DocumentTitleLink>
          </h2>
          <VersionPill versionNumber={result.versionNumber} />
          {result.limited && <LimitedTag />}
        </div>
        <div className="truncate text-xs text-ink-3">
          {typeName(result.mimeType)} · {formatSize(result.sizeBytes)} · {result.createdBy.name} ·{' '}
          <UploadedAt createdAt={result.createdAt} className="" />
        </div>
        <div className="truncate text-xs text-ink-3" title={place}>
          {place}
        </div>
        {result.snippet === undefined ? (
          <FoundInTheName description={result.description} words={words} />
        ) : result.snippet.length === 0 ? (
          <FoundInTheText />
        ) : (
          <Quotes snippet={result.snippet} />
        )}
      </div>
      <div className="flex shrink-0 items-start gap-1">
        {onPreview && (
          <PreviewButton
            document={result}
            onPreview={() => {
              onPreview(result);
            }}
          />
        )}
        {canDownload && <DownloadLink document={result} />}
      </div>
    </li>
  );
}
