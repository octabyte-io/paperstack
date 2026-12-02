import { render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { vi } from 'vitest';
import { DocumentPage } from '@/components/documents/document-page';
import { PluginFileLoading } from '@/components/plugins/plugin-sections';
import type { Document } from '@/document-list';
import type { DocumentAccess } from '@/signed-in';
import { contracts, janeMay, lease } from '@/testing/document-page-api';
import { limits } from '@/testing/upload-line';

/** Loads a plugin's UI file, as the page would; tests answer with their own fake files. */
export type LoadFile = (address: string) => Promise<unknown>;

/** Shows the document page on `document` for someone who may do what `may` says. */
export function showPage({
  document = lease,
  may = janeMay,
  load = vi.fn(() => Promise.resolve({ default: {} })),
}: { document?: Document; may?: DocumentAccess; load?: LoadFile } = {}) {
  const events = userEvent.setup();
  render(
    <PluginFileLoading value={load}>
      <DocumentPage
        document={document}
        folders={[contracts]}
        limits={limits}
        topLevel="manage"
        {...may}
      />
    </PluginFileLoading>,
  );
  return events;
}
