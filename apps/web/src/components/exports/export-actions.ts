import { showToast } from '@paperstack/ui/components/toast';
import { runApiAction } from '@/components/api-action';
import type { Export } from '@/export-view';
import { troubleText } from '@/form-problem';

/** How often a live export is read again to show how far it got (ADR 0142: a few seconds). */
export const followEveryMs = 3000;

/** What reading an export again answered: the export, gone (deleted or swept), or no answer. */
export type ReadAgain =
  { kind: 'read'; exported: Export } | { kind: 'gone' } | { kind: 'unanswered' };

/** Reads export `id` again. */
export const readExport = (id: string): Promise<ReadAgain> =>
  runApiAction(
    (api) => api.GET('/api/v1/exports/{id}', { params: { path: { id } } }),
    (status, body): ReadAgain =>
      status === 200
        ? { kind: 'read', exported: body as Export }
        : status === 404
          ? { kind: 'gone' }
          : { kind: 'unanswered' },
  );

/**
 * Cancels `exported` at once, without asking first, then hands `shown` the export as it now
 * stands: cancelled, or, when it ended meanwhile (ready, failed), read again to show how. When
 * neither could be had, a toast says why.
 */
export async function cancelExport(exported: Export, shown: (now: Export) => void): Promise<void> {
  const answer = await runApiAction(
    (api) => api.POST('/api/v1/exports/{id}/cancel', { params: { path: { id: exported.id } } }),
    (status, body) => (status === 200 ? (body as Export) : troubleText(body)),
  );
  if (typeof answer !== 'string') {
    shown(answer);
    return;
  }
  const again = await readExport(exported.id);
  if (again.kind === 'read') shown(again.exported);
  else showToast(answer, { tone: 'error' });
}

/**
 * Deletes `exported` (a ready one's ZIP goes with it) at once, one already gone counting as
 * deleted, then calls `deleted` and toasts "Export deleted"; a toast says why when it couldn't.
 */
export async function deleteExport(exported: Export, deleted: () => void): Promise<void> {
  const problem = await runApiAction(
    (api) => api.DELETE('/api/v1/exports/{id}', { params: { path: { id: exported.id } } }),
    (status, body) => (status === 204 || status === 404 ? undefined : troubleText(body)),
  );
  if (problem !== undefined) {
    showToast(problem, { tone: 'error' });
    return;
  }
  deleted();
  showToast('Export deleted');
}
