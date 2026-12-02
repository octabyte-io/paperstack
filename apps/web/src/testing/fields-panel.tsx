import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { DocumentDetails } from '@/components/documents/document-details';
import { DocumentFieldsSection } from '@/components/documents/document-fields-section';
import type { Document } from '@/document-list';
import { folderTree } from '@/folder-tree';
import { fieldsApi } from './fields-api';

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

/** A water bill with the Vendor field (`f2`) filled in. */
export const invoice: Document = {
  id: 'd1',
  title: 'Water bill',
  fileName: 'water-bill.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [{ fieldId: 'f2', value: 'City Water' }],
};

/**
 * The Fields card of `document`, as the document page's Details tab shows it, showing each saved
 * document as the api answered it.
 */
function Card({ document, canEdit }: { document: Document; canEdit: boolean }) {
  const [shown, setShown] = useState(document);
  return (
    <DocumentFieldsSection
      document={shown}
      canEdit={canEdit}
      onSaved={(saved) => {
        fieldsApi.document = saved;
        setShown(saved);
      }}
    />
  );
}

/**
 * The details panel (a quick look, showing only the fields filled in), open on `document`, showing
 * each saved document as the api answered it.
 */
function Panel({ document, canEdit }: { document: Document; canEdit: boolean }) {
  const [shown, setShown] = useState(document);
  return (
    <DocumentDetails
      document={shown}
      open
      onClose={() => undefined}
      canEdit={canEdit}
      canDownload
      canCreateTags={false}
      onSaved={(saved) => {
        fieldsApi.document = saved;
        setShown(saved);
      }}
      tree={folderTree([])}
      topLevel="delete"
      onMove={() => Promise.resolve(undefined)}
      onFolderMade={() => undefined}
    />
  );
}

/** Shows the Fields card of `document`, every field, for someone who may (or may not) edit it. */
export function showFieldsCard(document: Document = invoice, canEdit = true) {
  render(<Card document={document} canEdit={canEdit} />);
  return userEvent.setup();
}

/** Opens the details panel on `document` for someone who may (or may not) edit it. */
export function openQuickLook(document: Document = invoice, canEdit = true) {
  render(<Panel document={document} canEdit={canEdit} />);
  return userEvent.setup();
}

/**
 * The Fields card, once the field list has come; a busy machine may take a few seconds to show the
 * first panel of a file.
 */
export const fieldsCard = () => screen.findByRole('region', { name: 'Fields' }, { timeout: 5000 });

/** Each line of the Fields card as "name: value". */
export function lines(card: HTMLElement): string[] {
  return within(card)
    .getAllByRole('term')
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent ?? ''}`);
}
