import { runApiAction } from '@/components/api-action';
import { documentIn } from '@/document-answer';
import type { Document } from '@/document-list';

/**
 * Reads document `id` again after a change: the status (0 when the api didn't answer), and the
 * document when it came back (200).
 */
export const readDocument = (id: string): Promise<{ status: number; document?: Document }> =>
  runApiAction(
    (api) => api.GET('/api/v1/documents/{id}', { params: { path: { id } } }),
    (status, body) => ({ status, document: status === 200 ? documentIn(body) : undefined }),
  );
