'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { runApiAction } from '@/components/api-action';
import {
  cancelExport,
  deleteExport,
  followEveryMs,
  readExport,
} from '@/components/exports/export-actions';
import { ExportDialog } from '@/components/exports/export-dialog';
import { ExportTray } from '@/components/exports/export-tray';
import { type Export, type ExportScope, isLive } from '@/export-view';

/** The export the tray follows, and whether an email will follow once it is ready. */
interface Followed {
  exported: Export;
  emails: boolean;
}

/**
 * Opens the Export dialog for a folder, the selected documents or the whole organization; there
 * is none for someone who may not export.
 */
const ExportContext = createContext<((scope: ExportScope) => void) | undefined>(undefined);

/**
 * The tray's export: on the first page shown, the person's newest export if it is still waiting
 * or being built (so the tray comes back after a reload); while it is live, read again every few
 * seconds.
 */
function useFollowed(): [Followed | undefined, (next: Followed | undefined) => void] {
  const [followed, setFollowed] = useState<Followed>();

  useEffect(() => {
    // Starting an export waits for any other to end, so a live one is always the newest.
    void runApiAction(
      (api) => api.GET('/api/v1/exports', { params: { query: { limit: 1 } } }),
      (status, body) => (status === 200 ? (body as { items: Export[] }).items[0] : undefined),
    ).then((newest) => {
      if (newest && isLive(newest))
        setFollowed((shown) => shown ?? { exported: newest, emails: false });
    });
  }, []);

  const liveId = followed && isLive(followed.exported) ? followed.exported.id : undefined;
  useEffect(() => {
    if (liveId === undefined) return;
    const timer = setInterval(() => {
      void readExport(liveId).then((answer) => {
        setFollowed((shown) => {
          if (shown?.exported.id !== liveId) return shown;
          if (answer.kind === 'read') return { ...shown, exported: answer.exported };
          return answer.kind === 'gone' ? undefined : shown;
        });
      });
    }, followEveryMs);
    return () => {
      clearInterval(timer);
    };
  }, [liveId]);

  return [followed, setFollowed];
}

/**
 * Exports for someone who may export (`mayExport`: their role holds `documents.download`): owns the
 * Export dialog, opened from a folder's ⋯ menu, the documents list's selection bar or Settings ›
 * Organization, and the export tray. Held by the layout the
 * signed-in pages share, so the tray follows the person from page to page. For anyone else it adds
 * nothing.
 */
export function ExportProvider({
  mayExport,
  children,
}: {
  mayExport: boolean;
  children: ReactNode;
}) {
  return mayExport ? <ActiveExports>{children}</ActiveExports> : children;
}

function ActiveExports({ children }: { children: ReactNode }) {
  // Each opening is new (a count apart), so the dialog previews again even for the same scope.
  const [asking, setAsking] = useState<{ scope: ExportScope; opening: number }>();
  const [followed, setFollowed] = useFollowed();
  const openExport = useCallback((scope: ExportScope) => {
    setAsking((shown) => ({ scope, opening: (shown?.opening ?? 0) + 1 }));
  }, []);

  const cancel = (exported: Export) => {
    void cancelExport(exported, (answer) => {
      setFollowed({ exported: answer, emails: false });
    });
  };

  const remove = (exported: Export) => {
    void deleteExport(exported, () => {
      setFollowed(undefined);
    });
  };

  return (
    <ExportContext value={openExport}>
      {children}
      {asking && (
        <ExportDialog
          key={asking.opening}
          scope={asking.scope}
          onClose={() => {
            setAsking(undefined);
          }}
          onStarted={(exported, emails) => {
            setAsking(undefined);
            setFollowed({ exported, emails });
          }}
        />
      )}
      {followed && (
        <ExportTray
          key={followed.exported.id}
          exported={followed.exported}
          emails={followed.emails}
          onCancel={() => {
            cancel(followed.exported);
          }}
          onRemove={() => {
            remove(followed.exported);
          }}
          onClose={() => {
            setFollowed(undefined);
          }}
        />
      )}
    </ExportContext>
  );
}

/**
 * How to open the Export dialog for a folder, the selected documents or the whole organization;
 * `undefined` for someone who may not export.
 */
export function useExport(): ((scope: ExportScope) => void) | undefined {
  return useContext(ExportContext);
}
