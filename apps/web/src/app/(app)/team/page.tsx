import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { TeamList } from '@/components/team/team-list';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { can, getSignedIn } from '@/signed-in';
import { loadTeamPage } from '@/team-page-data';

export const metadata: Metadata = { title: 'Team · PaperStack' };

// Only a role with `team.view` may open the team; anyone else gets the "no access" screen here, at
// this address. The api has the last word: a role changed meanwhile gets `403 not_allowed`, and
// the same screen. The page gate only lets signed-in users here, so `signedIn` is always there.
export default async function TeamPage() {
  const signedIn = await getSignedIn();
  const team = await loadIfAllowed(can(signedIn, 'team.view'), loadTeamPage);
  if (team.kind === 'signed-out' || !signedIn) redirect(signInAddress('/team', true));
  return (
    <AppFrame signedIn={signedIn} current="team">
      {team.kind === 'loaded' ? (
        <TeamList
          people={team.data.people}
          invites={team.data.invites}
          yourMembershipId={signedIn.membership.id}
          canInvite={can(signedIn, 'team.invite')}
          canChangeRole={can(signedIn, 'team.changeRole')}
          canDeactivate={can(signedIn, 'team.deactivate')}
          canSeeAccessTokens={can(signedIn, 'accessTokens.manageAll')}
        />
      ) : team.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Team" problem="The team could not be loaded" />
      )}
    </AppFrame>
  );
}
