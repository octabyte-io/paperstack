import { PublicShell } from '@paperstack/ui/components/public-shell';
import type { Metadata } from 'next';
import { LicensesScreen } from '@/components/licenses/licenses-screen';
import { SiteFooter } from '@/components/site-footer';
import { coreLicenseText } from '@/core-license-text';

export const metadata: Metadata = { title: 'Licenses · PaperStack' };

// Built once with the app, and open to anyone: signed out, before setup and while the api is down.
export const dynamic = 'force-static';

export default async function LicensesPage() {
  return (
    <PublicShell footer={<SiteFooter />}>
      <LicensesScreen text={await coreLicenseText()} />
    </PublicShell>
  );
}
