'use client';

import { Fact, Facts } from '@paperstack/ui/components/facts';
import { useNow } from '@paperstack/ui/lib/use-now';
import type { ReactNode } from 'react';
import { EditInPlace } from '@/components/documents/edit-in-place';
import { NamedUser } from '@/components/named-user';
import { formatSize, typeName } from '@/document-format';
import type { Document } from '@/document-list';
import { formatMoment } from '@/time-format';

/**
 * The details panel's facts card: the file name (changed in place for someone who may edit), type,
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
  const now = useNow();
  const uploaded = now && formatMoment(document.createdAt, now);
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
        <time dateTime={document.createdAt} title={uploaded?.full}>
          {uploaded?.label}
        </time>
      </Fact>
      <Fact name="Uploaded by">
        <NamedUser user={document.createdBy} />
      </Fact>
    </Facts>
  );
}
