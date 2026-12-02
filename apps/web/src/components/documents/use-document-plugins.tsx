'use client';

import { useRouter } from 'next/navigation';
import { readDocument } from '@/components/documents/read-document';
import type { PluginTabs } from '@/components/documents/document-tabs';
import { PluginFacts } from '@/components/plugins/plugin-facts';
import { PluginSections } from '@/components/plugins/plugin-sections';
import { PluginTabBody } from '@/components/plugins/plugin-tab';
import {
  PluginToolbar,
  pluginMenuItems,
  type PluginUIList,
  usePluginUI,
} from '@/components/plugins/plugin-ui-registry';
import type { Document } from '@/document-list';
import type { SectionOn } from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';

/**
 * The plugins' entries on a document while document `openId` is open, wherever it shows (the
 * details panel, the viewer, the document page): its toolbar `buttons`, and its `parts` (action
 * items for the ⋯ menu, sections, fact lines and tabs) for `person`. None in the trash (`inTrash`).
 * A change call that answered reads the page and the document again, handing the document to
 * `onSaved`. With `shared`, the page's own read of the plugins, it reads nothing itself. Render
 * `view` once.
 */
export function useDocumentPlugins({
  openId,
  shared,
  onSaved,
}: {
  openId: string | undefined;
  shared?: PluginUIList | undefined;
  onSaved: (document: Document) => void;
}) {
  const router = useRouter();
  const plugins = usePluginUI({
    openId,
    shared,
    // A change call may have changed the document: the page and the document are read again.
    onChanged: (document) => {
      router.refresh();
      void readDocument(document.id).then(({ document: read }) => {
        if (read) onSaved(read);
      });
    },
  });
  /** The plugins' toolbar buttons on `document`: icons, or labelled buttons (`labelled`). */
  const buttons = (document: Document, inTrash: boolean, labelled = false) => (
    <PluginToolbar ui={plugins} document={document} inTrash={inTrash} labelled={labelled} />
  );
  /** The plugins' action items, sections, fact lines and tabs on `document` for `person`. */
  const parts = (document: Document, person: PersonLooking | undefined, inTrash: boolean) => {
    // Fact lines and tabs only read: they show from `documents.view`.
    const views = person?.can.includes('documents.view') === true;
    const pluginTabs: PluginTabs | undefined =
      person && views
        ? {
            entries: plugins.tabs(document, inTrash),
            body: (entry: SectionOn, off: boolean) => (
              <PluginTabBody
                ui={plugins}
                entry={entry}
                document={document}
                person={person}
                off={off}
              />
            ),
          }
        : undefined;
    return {
      pluginActions: pluginMenuItems(plugins, document, inTrash),
      pluginSections: person && (
        <PluginSections ui={plugins} document={document} person={person} inTrash={inTrash} />
      ),
      pluginFacts: views && <PluginFacts ui={plugins} document={document} inTrash={inTrash} />,
      pluginTabs,
    };
  };
  return { buttons, parts, view: plugins.view };
}
