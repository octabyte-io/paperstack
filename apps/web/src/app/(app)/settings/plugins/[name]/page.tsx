import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { NoSuchPlugin } from '@/components/plugins/plugin-page-header';
import { PluginPage } from '@/components/plugins/plugin-page';
import { loadIfAllowed } from '@/page-load';
import { pluginPageAddress } from '@/plugin-list';
import { loadPluginsPage } from '@/plugins-page-data';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { can, getSignedIn, personLooking } from '@/signed-in';

export const metadata: Metadata = { title: 'Plugin · PaperStack' };

// One plugin's own page, for the roles that may open Settings › Plugins; anyone else gets the
// "no access" screen here. The plugin comes from the plugins list, picked by its fixed name. The
// page gate only lets signed-in users here, so `signedIn` is always there.
export default async function PluginSettingsPage({
  params,
}: {
  params: Promise<{ name: string }>;
}) {
  const { name } = await params;
  const signedIn = await getSignedIn();
  const page = await loadIfAllowed(mayOpenSettings(signedIn, 'plugins'), loadPluginsPage);
  if (page.kind === 'signed-out' || !signedIn) {
    redirect(signInAddress(pluginPageAddress(name), true));
  }
  return (
    <AppFrame signedIn={signedIn} current="settings" section="plugins">
      {page.kind === 'loaded' ? (
        page.data.plugins.some((plugin) => plugin.name === name) ? (
          <PluginPage
            list={page.data}
            name={name}
            mayRunCommands={can(signedIn, 'plugins.manage')}
            person={personLooking(signedIn)}
          />
        ) : (
          <NoSuchPlugin name={name} />
        )
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Plugin" problem="The plugin could not be loaded" />
      )}
    </AppFrame>
  );
}
