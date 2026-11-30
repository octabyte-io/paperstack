import { PublicShell } from '@paperstack/ui/components/public-shell';
import type { Metadata } from 'next';
import { SignInScreen } from '@/components/sign-in/sign-in-screen';
import { SiteFooter } from '@/components/site-footer';
import { signInFlags } from '@/sign-in-address';
import { arrivalBanner, type SignInQuery } from '@/sign-in-form-state';

export const metadata: Metadata = { title: 'Sign in · PaperStack' };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

// The page gate only lets signed-out visitors here, and only once setup is done.
export default async function SignInPage({ searchParams }: { searchParams: Promise<SignInQuery> }) {
  const query = await searchParams;
  return (
    <PublicShell footer={<SiteFooter />}>
      <SignInScreen
        email={first(query[signInFlags.email])}
        next={first(query.next)}
        arrival={arrivalBanner(query)}
      />
    </PublicShell>
  );
}
