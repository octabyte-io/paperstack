import { BrandCard } from '@paperstack/ui/components/brand-card';
import { PublicShell } from '@paperstack/ui/components/public-shell';
import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/forgot-password/forgot-password-form';
import { SiteFooter } from '@/components/site-footer';

export const metadata: Metadata = { title: 'Forgot password · PaperStack' };

// The page gate lets anyone here once setup is done.
export default function ForgotPasswordPage() {
  return (
    <PublicShell footer={<SiteFooter />}>
      <BrandCard>
        <ForgotPasswordForm />
      </BrandCard>
    </PublicShell>
  );
}
