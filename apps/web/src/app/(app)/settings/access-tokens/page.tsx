import { PageHeader } from '@paperstack/ui/components/page-header';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { OrganizationAccessTokens } from '@/components/settings/organization-access-tokens';
import { organizationTokensAddress } from '@/organization-access-tokens';
import { loadOrganizationTokensPage, personInAddress } from '@/organization-access-tokens-data';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Access tokens · PaperStack' };

// Everyone's access tokens, for a role with `accessTokens.manageAll` (Owner and Admin); anyone else
// gets the "no access" screen here, at this address. The api has the last word: a role changed
// meanwhile gets `403 not_allowed`, and the same screen. `?person=<membership id>` filters to one
// person (the Team page links here so). The page gate only lets signed-in users here, so
// `signedIn` is always there.
export default async function AccessTokensSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const person = personInAddress(await searchParams);
  const signedIn = await getSignedIn();
  const page = await loadIfAllowed(mayOpenSettings(signedIn, 'access-tokens'), () =>
    loadOrganizationTokensPage(person),
  );
  if (page.kind === 'signed-out' || !signedIn) {
    redirect(signInAddress(organizationTokensAddress(person), true));
  }
  return (
    <AppFrame signedIn={signedIn} current="settings" section="access-tokens">
      {page.kind === 'loaded' ? (
        <>
          <PageHeader
            trail={['Settings']}
            title="Access tokens"
            description="Every access token in the organization, by the person who made it. Revoke one to stop the script using it at once."
          />
          <OrganizationAccessTokens
            key={page.data.person?.membershipId ?? 'everyone'}
            firstPage={page.data.firstPage}
            people={page.data.people}
            person={page.data.person}
            you={{ name: signedIn.user.name, role: signedIn.membership.role }}
          />
        </>
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Access tokens" problem="The access tokens could not be loaded" />
      )}
    </AppFrame>
  );
}
