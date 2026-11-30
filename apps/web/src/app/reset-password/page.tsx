import { BrandCard } from '@paperstack/ui/components/brand-card';
import { PublicShell } from '@paperstack/ui/components/public-shell';
import type { Metadata } from 'next';
import { ResetPasswordCard } from '@/components/reset-password/reset-password-card';
import { SiteFooter } from '@/components/site-footer';

export const metadata: Metadata = { title: 'Choose a new password · PaperStack' };

// The page gate lets anyone here once setup is done. The link's token is in the address's `#`,
// which only the browser sees; the page also sends `Referrer-Policy: no-referrer` (next.config.ts).
export default function ResetPasswordPage() {
  return (
    <PublicShell footer={<SiteFooter />}>
      <BrandCard>
        <ResetPasswordCard />
      </BrandCard>
    </PublicShell>
  );
}
