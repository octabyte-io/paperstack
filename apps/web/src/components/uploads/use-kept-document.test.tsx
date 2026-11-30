// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import { kept } from '@/testing/upload-line';
import { useKeptDocument } from './use-kept-document';

/** The fake api's answers, by path and cursor (`first` for none); anything else answers 404. */
const api = vi.hoisted(() => ({ answers: new Map<string, unknown>() }));

vi.mock('@/lib/api/client', async () => {
  const { default: create } = await import('openapi-fetch');
  return {
    createApiClient: () =>
      create<paths>({
        baseUrl: 'http://web.test',
        fetch: (request: Request) => {
          const url = new URL(request.url);
          const answer = api.answers.get(
            `${url.pathname} ${url.searchParams.get('cursor') ?? 'first'}`,
          );
          return Promise.resolve(
            answer === undefined ? new Response(null, { status: 404 }) : Response.json(answer),
          );
        },
      }),
  };
});

const sara = { id: '0190a1b2-c3d4-7e5f-8a9b-000000000021', name: 'Sara Hill', deactivated: false };
const jane = {
  id: '0190a1b2-c3d4-7e5f-8a9b-000000000022',
  name: 'Jane Müller',
  deactivated: false,
};
const documentPath = `/api/v1/documents/${kept.documentId}`;

/** Version `number` of the kept document, saved by `by` at `at`. */
const version = (number: number, by: typeof sara, at: string) => ({
  number,
  fileName: 'Office lease.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  sha256: 'a'.repeat(64),
  changeNote: '',
  restoredFrom: null,
  createdAt: at,
  createdBy: by,
});

/** The kept document in use, uploaded by Jane; its version 2 (current) saved by Jane too. */
function keptInUse() {
  api.answers.set(`${documentPath} first`, {
    id: kept.documentId,
    title: 'Office lease',
    folder: { id: 'f1', name: 'Contracts' },
    createdAt: '2026-09-01T09:00:00.000Z',
    createdBy: jane,
  });
}

afterEach(() => {
  cleanup();
  api.answers.clear();
});

describe('the kept document the Review panel shows', () => {
  it('tells who saved the matching version and when, not who uploaded the document', async () => {
    keptInUse();
    api.answers.set(`${documentPath}/versions first`, {
      items: [
        version(2, jane, '2026-10-01T09:00:00.000Z'),
        version(1, sara, '2026-09-01T09:00:00.000Z'),
      ],
      nextCursor: null,
    });
    const match = { ...kept, versionNumber: 1, isCurrentVersion: false };

    const { result } = renderHook(() => useKeptDocument(match));

    await waitFor(() => {
      expect(result.current).toEqual({
        folder: { id: 'f1', name: 'Contracts' },
        event: 'Uploaded',
        who: sara,
        when: '2026-09-01T09:00:00.000Z',
      });
    });
  });

  it('finds the matching version on a later page of the history', async () => {
    keptInUse();
    api.answers.set(`${documentPath}/versions first`, {
      items: [version(3, jane, '2026-10-02T09:00:00.000Z')],
      nextCursor: 'next',
    });
    api.answers.set(`${documentPath}/versions next`, {
      items: [version(2, sara, '2026-10-01T09:00:00.000Z')],
      nextCursor: null,
    });
    const match = { ...kept, versionNumber: 2, isCurrentVersion: false };

    const { result } = renderHook(() => useKeptDocument(match));

    await waitFor(() => {
      expect(result.current).toMatchObject({ who: sara, when: '2026-10-01T09:00:00.000Z' });
    });
  });

  it('tells who moved a trashed document to the trash and when, with no folder', async () => {
    api.answers.set('/api/v1/trash first', {
      items: [{ id: kept.documentId, deletedAt: '2026-10-03T09:00:00.000Z', deletedBy: jane }],
      nextCursor: null,
    });

    const { result } = renderHook(() => useKeptDocument({ ...kept, inTrash: true }));

    await waitFor(() => {
      expect(result.current).toEqual({
        event: 'Moved to the trash',
        who: jane,
        when: '2026-10-03T09:00:00.000Z',
      });
    });
  });

  it('tells nothing more when the kept document can no longer be read', async () => {
    const { result } = renderHook(() => useKeptDocument(kept));

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current).toBeUndefined();
  });
});
