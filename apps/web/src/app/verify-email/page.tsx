import { BrandCard } from '@paperstack/ui/components/brand-card';
import { PublicShell } from '@paperstack/ui/components/public-shell';
import type { Metadata } from 'next';
import { SiteFooter } from '@/components/site-footer';
import { VerifyEmailCard } from '@/components/verify-email/verify-email-card';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Verify your email · PaperStack' };

// The page gate lets anyone here once setup is done, signed in or not. The link's token is in the
// address's `#`, which only the browser sees; `next.config.ts` sends `Referrer-Policy: no-referrer`.
export default async function VerifyEmailPage() {
  return (
    <PublicShell footer={<SiteFooter />}>
      <BrandCard>
        <VerifyEmailCard signedIn={await getSignedIn()} />
      </BrandCard>
    </PublicShell>
  );
}
