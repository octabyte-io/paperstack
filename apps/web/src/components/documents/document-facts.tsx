'use client';

import { Fact, Facts } from '@paperstack/ui/components/facts';
import { useNow } from '@paperstack/ui/lib/use-now';
import type { ReactNode } from 'react';
import { EditInPlace } from '@/components/documents/edit-in-place';
import { NamedUser } from '@/components/named-user';
import { readOnlyLines } from '@/document-access';
import { formatSize, typeName } from '@/document-format';
import type { Document } from '@/document-list';
import { formatMoment } from '@/time-format';

/** When `document` was uploaded, worded in the viewer's own clock, the full moment on hover. */
function UploadedMoment({ document }: { document: Document }) {
  const now = useNow();
  const uploaded = now && formatMoment(document.createdAt, now);
  return (
    <time dateTime={document.createdAt} title={uploaded?.full}>
      {uploaded?.label}
    </time>
  );
}

/**
 * The details panel's short facts card: type and size on one line, who uploaded it and when, and
 * who has access in one line (following its folder, or limited to chosen people); then the
 * plugins' fact lines (`pluginFacts`), in their own block at the end.
 */
export function DocumentQuickFacts({
  document,
  pluginFacts,
}: {
  document: Document;
  pluginFacts?: ReactNode;
}) {
  const [access] = readOnlyLines(document);
  return (
    <Facts className="mt-4" after={pluginFacts}>
      <Fact name="Type">{`${typeName(document.mimeType)} · ${formatSize(document.sizeBytes)}`}</Fact>
      <Fact name="Uploaded by">
        <NamedUser user={document.createdBy} />
      </Fact>
      <Fact name="Uploaded">
        <UploadedMoment document={document} />
      </Fact>
      <Fact name="Access">{access}</Fact>
    </Facts>
  );
}

/**
 * The document page's facts card: the file name (changed in place for someone who may edit), type,
 * size, when it was uploaded and by whom; then the plugins' fact lines (`pluginFacts`), in their own
 * block at the end.
 */
export function DocumentFacts({
  document,
  canEdit,
  onSaved,
  pluginFacts,
}: {
  document: Document;
  canEdit: boolean;
  onSaved: (document: Document) => void;
  pluginFacts?: ReactNode;
}) {
  return (
    <Facts className="mt-4" after={pluginFacts}>
      <Fact name="File name">
        <EditInPlace
          document={document}
          canEdit={canEdit}
          onSaved={onSaved}
          field="fileName"
          label="File name"
          alignEnd
        >
          {document.fileName}
        </EditInPlace>
      </Fact>
      <Fact name="Type">{typeName(document.mimeType)}</Fact>
      <Fact name="Size">{formatSize(document.sizeBytes)}</Fact>
      <Fact name="Uploaded">
        <UploadedMoment document={document} />
      </Fact>
      <Fact name="Uploaded by">
        <NamedUser user={document.createdBy} />
      </Fact>
    </Facts>
  );
}
