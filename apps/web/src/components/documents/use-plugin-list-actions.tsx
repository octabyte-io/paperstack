'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { Toast } from '@paperstack/ui/components/toast';
import { useCallback, useEffect, useRef, useState } from 'react';
import { runApiAction } from '@/components/api-action';
import type { PluginUIList } from '@/components/plugins/plugin-ui-registry';
import { useLatestCallback } from '@/components/use-latest-callback';
import type { Document } from '@/document-list';
import {
  type ListActionOn,
  listActionEntries,
  runEnd,
  runIsLive,
  type StartedRun,
  type StartOutcome,
  startOutcome,
} from '@/plugin-list-actions';

/** How often the page reads each run it started, in ms. */
const readEveryMs = 3000;

/** A run this page started and still follows: its plugin, its label and its documents. */
interface Followed {
  plugin: string;
  label: string;
  runId: string;
  documentIds: readonly string[];
}

/** A list action's click on the selected documents, waiting for its `confirm` answer or starting. */
interface Click {
  entry: ListActionOn;
  documents: readonly Document[];
}

/** A toast of the list actions: its words, and the documents to select again, if any. */
interface Note {
  id: number;
  tone: 'success' | 'error';
  text: string;
  failed: readonly string[];
  /** Whether it ends a run, so Owner and Admins get "See run". */
  ended: boolean;
}

/** Asks the api to start `entry` on `documents`: what it came to. */
const startOn = ({ entry, documents }: Click): Promise<StartOutcome> =>
  runApiAction(
    (api) =>
      api.POST('/api/v1/plugin-list-actions/{plugin}/{action}', {
        params: { path: { plugin: entry.plugin.name, action: entry.action.key } },
        body: { documentIds: documents.map(({ id }) => id) },
      }),
    (status, body) => startOutcome(entry, documents.length, status, body),
  );

/** Reads run `runId` of `plugin` that this person started: it, or nothing when it can't say. */
const readRun = ({ plugin, runId }: Followed): Promise<StartedRun | undefined> =>
  runApiAction(
    (api) =>
      api.GET('/api/v1/plugin-list-actions/{plugin}/runs/{run}', {
        params: { path: { plugin, run: runId } },
      }),
    (status, body) => (status === 200 ? (body as StartedRun) : undefined),
  );

/**
 * The plugin list actions of the documents list (ADR 0110): the entries of the page's plugins
 * (`pluginList`) in their order, `click` to
 * start one on the selected documents (asking its `confirm` question first), `starting` while its
 * start request is out, and `runningOn` for the label of a started run still being worked on a
 * document. A started run clears the selection (`cleared`); the page reads it every few seconds
 * until it ends, then says what came of it, reads its rows again (`readAgain`) and, when some
 * failed, offers to select exactly those (`select`). Owner and Admins (`seesRuns`) also get "See
 * run". Leaving the page drops what it follows.
 */
export function usePluginListActions({
  pluginList: { plugins, drop },
  cleared,
  readAgain,
  select,
  seesRuns,
}: {
  pluginList: PluginUIList;
  cleared: () => void;
  readAgain: (ids: readonly string[]) => void;
  select: (ids: readonly string[]) => void;
  seesRuns: boolean;
}) {
  const [asking, setAsking] = useState<Click>();
  const [starting, setStarting] = useState<Click>();
  const [followed, setFollowed] = useState<readonly Followed[]>([]);
  const [note, setNote] = useState<Note>();

  const start = (click: Click) => {
    setStarting(click);
    void startOn(click).then((outcome) => {
      setStarting(undefined);
      setAsking(undefined);
      setNote({
        id: Date.now(),
        tone: outcome.kind === 'started' ? 'success' : 'error',
        text: outcome.text,
        failed: [],
        ended: false,
      });
      if (outcome.kind === 'refused') {
        if (outcome.off) drop(click.entry.plugin.name);
        return;
      }
      cleared();
      setFollowed((last) => [
        ...last,
        {
          plugin: click.entry.plugin.name,
          label: click.entry.action.label,
          runId: outcome.run.id,
          documentIds: click.documents.map(({ id }) => id),
        },
      ]);
    });
  };

  // The runs already said to have ended, so two reads out at once never say it twice.
  const said = useRef(new Set<string>());
  const ended = useLatestCallback((run: Followed, read: StartedRun) => {
    if (said.current.has(run.runId)) return;
    said.current.add(run.runId);
    setFollowed((last) => last.filter((each) => each.runId !== run.runId));
    const end = runEnd(run.label, read);
    setNote({ id: Date.now(), ...end, ended: true });
    readAgain(run.documentIds);
  });

  const following = followed.length > 0;
  const readAll = useLatestCallback(() => {
    for (const run of followed) {
      void readRun(run).then((read) => {
        if (read && !runIsLive(read)) ended(run, read);
      });
    }
  });
  useEffect(() => {
    if (!following) return;
    const timer = setInterval(readAll, readEveryMs);
    return () => {
      clearInterval(timer);
    };
  }, [following, readAll]);

  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);

  const failed = note?.failed ?? [];
  const view = (
    <>
      <ConfirmDialog
        open={asking !== undefined}
        question={asking?.entry.action.confirm ?? ''}
        confirmLabel={asking?.entry.action.label ?? ''}
        busy={asking !== undefined && starting === asking}
        onConfirm={() => {
          if (asking) start(asking);
        }}
        onCancel={() => {
          setAsking(undefined);
        }}
      />
      {note && (
        <Toast
          key={note.id}
          tone={note.tone}
          onClose={closeNote}
          actions={[
            ...(failed.length > 0
              ? [
                  {
                    label: `Select the ${String(failed.length)}`,
                    onClick: () => {
                      select(failed);
                      closeNote();
                    },
                  },
                ]
              : []),
            ...(note.ended && seesRuns ? [{ label: 'See run', href: '/settings/plugins' }] : []),
          ]}
        >
          {note.text}
        </Toast>
      )}
    </>
  );

  return {
    entries: listActionEntries(plugins),
    /** Starts `entry` on `documents`, once its `confirm` question is answered. */
    click: (entry: ListActionOn, documents: readonly Document[]) => {
      if (starting) return;
      if (entry.action.confirm === null) start({ entry, documents });
      else setAsking({ entry, documents });
    },
    /** The `<plugin>/<action>` whose start request is out, if any. */
    starting: starting && `${starting.entry.plugin.name}/${starting.entry.action.key}`,
    /** The label of a run this page started still being worked on `id` ("Re-tag"), if any. */
    runningOn: (id: string) => followed.find(({ documentIds }) => documentIds.includes(id))?.label,
    view,
  };
}
