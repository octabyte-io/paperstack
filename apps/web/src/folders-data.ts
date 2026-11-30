import { cache } from 'react';
import type { Folder } from '@/folder-tree';
import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import { settings } from '@/settings';

/**
 * Asks the api, on the private network and as the visitor, for every folder of the organization.
 * Asked once per request, however many parts of the page (the sidebar, the Documents page) need it.
 */
export const askForFolders = cache(async function askForFolders() {
  return createApiClient(settings().API_INTERNAL_URL).GET(
    '/api/v1/folders',
    await visitorRequest(),
  );
});

/** Every folder of the organization, flat; none when the api refuses or can't answer. */
export async function loadFolders(): Promise<Folder[] | undefined> {
  try {
    return (await askForFolders()).data?.items;
  } catch {
    return undefined;
  }
}
