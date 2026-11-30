import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { RestartLine } from '@/components/plugins/plugin-notes';
import { PluginsHeader } from '@/components/plugins/plugins-header';
import { PluginsSettings } from '@/components/plugins/plugins-settings';
import { loadIfAllowed } from '@/page-load';
import { loadPluginsPage } from '@/plugins-page-data';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { can, getSignedIn, personLooking } from '@/signed-in';

export const metadata: Metadata = { title: 'Plugins · PaperStack' };

// Every plugin this install found in its plugins folder, to install, turn on, turn off and
// uninstall, for a role with `plugins.manage` (Owner and Admin); anyone else gets the "no access"
// screen here, at this address. The api has the last word: a role changed meanwhile gets `403 not_allowed`, and the same
// screen. `?plugin=<name>` opens that plugin's details, with its Jobs (Settings → System links
// there). The page gate only lets signed-in users here, so `signedIn` is always there.
export default async function PluginsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { plugin } = await searchParams;
  const signedIn = await getSignedIn();
  const page = await loadIfAllowed(mayOpenSettings(signedIn, 'plugins'), loadPluginsPage);
  if (page.kind === 'signed-out' || !signedIn) redirect(signInAddress('/settings/plugins', true));
  return (
    <AppFrame signedIn={signedIn} current="settings" section="plugins">
      {page.kind === 'loaded' ? (
        <>
          <PluginsHeader />
          <PluginsSettings
            list={page.data}
            mayRunCommands={can(signedIn, 'plugins.manage')}
            person={personLooking(signedIn)}
            opened={typeof plugin === 'string' ? plugin : undefined}
          />
          <RestartLine />
        </>
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Plugins" problem="The plugins could not be loaded" />
      )}
    </AppFrame>
  );
}
