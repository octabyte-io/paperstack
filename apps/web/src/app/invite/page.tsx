import { BrandCard } from '@paperstack/ui/components/brand-card';
import { PublicShell } from '@paperstack/ui/components/public-shell';
import type { Metadata } from 'next';
import { InviteJoin } from '@/components/invite/invite-join';
import { SiteFooter } from '@/components/site-footer';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Join your team · PaperStack' };

// The page gate lets anyone here once setup is done, signed in or not. The link's token is in the
// address's `#`, which only the browser sees.
export default async function InvitePage() {
  return (
    <PublicShell footer={<SiteFooter />}>
      <BrandCard>
        <InviteJoin signedIn={await getSignedIn()} />
      </BrandCard>
    </PublicShell>
  );
}
