'use client';

import { useEffect, useState } from 'react';
import { createApiClient } from '@/lib/api/client';

/** A plugin installed in the organization: its fixed name and display name. */
export interface InstalledPlugin {
  name: string;
  displayName: string;
}

/**
 * The plugins installed in the organization, in the plugins list's order, asked for through the
 * shared browser-side client once `wanted` (a menu opened, a plugin's entry shown): undefined
 * until then and while it loads, and empty when the list can't be had (a role that may not manage
 * plugins, say).
 */
export function useInstalledPlugins(wanted: boolean): readonly InstalledPlugin[] | undefined {
  const [installed, setInstalled] = useState<readonly InstalledPlugin[]>();
  const asked = wanted || installed !== undefined;
  useEffect(() => {
    if (!asked) return;
    let current = true;
    void createApiClient()
      .GET('/api/v1/plugins')
      .then(({ data }) =>
        (data?.plugins ?? []).flatMap(({ name, displayName, installed: saved }) =>
          saved === null ? [] : [{ name, displayName }],
        ),
      )
      .catch(() => [])
      .then((found) => {
        if (current) setInstalled(found);
      });
    return () => {
      current = false;
    };
  }, [asked]);
  return installed;
}
