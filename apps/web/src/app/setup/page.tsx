import { PublicShell } from '@paperstack/ui/components/public-shell';
import type { Metadata } from 'next';
import { SetupScreen } from '@/components/setup/setup-screen';
import { SiteFooter } from '@/components/site-footer';

export const metadata: Metadata = { title: 'Setup · PaperStack' };

// The setup gate only lets people here while setup isn't done.
export default function SetupPage() {
  return (
    <PublicShell footer={<SiteFooter />}>
      <SetupScreen />
    </PublicShell>
  );
}
