import { Alert } from '@paperstack/ui/components/alert';
import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { PageHeader } from '@paperstack/ui/components/page-header';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { scopeChoices } from '@/access-tokens';
import { AboutYou } from '@/components/profile/about-you';
import { AccessTokens } from '@/components/profile/access-tokens';
import { SignedInBrowsers } from '@/components/profile/signed-in-browsers';
import { YourExports } from '@/components/profile/your-exports';
import { EmailAddressSection } from '@/components/verify-email/email-address-section';
import { loadAccessTokens, loadSignedInBrowsers } from '@/profile-page-data';
import { signInAddress } from '@/sign-in-address';
import { can, getSignedIn } from '@/signed-in';
import { pageLoadFailedText } from '@/page-load';

export const metadata: Metadata = { title: 'Profile · PaperStack' };

// The page gate only lets signed-in people here, so `signedIn` is always there. Later sections
// stack below these.
export default async function ProfilePage() {
  const [signedIn, browsers, tokens] = await Promise.all([
    getSignedIn(),
    loadSignedInBrowsers(),
    loadAccessTokens(),
  ]);
  if (browsers === 'signed-out' || tokens === 'signed-out' || !signedIn)
    redirect(signInAddress('/profile', true));
  return (
    <AppFrame signedIn={signedIn}>
      <PageHeader
        title="Profile"
        description="Who you are in PaperStack, where you're signed in and your access tokens."
      />
      <AboutYou signedIn={signedIn} />
      <LabelledSection
        title="Where you're signed in"
        help="Every browser you're signed in on. Look for any you don't recognize."
      >
        {browsers === 'failed' ? (
          <Alert title="The browsers you're signed in on could not be loaded">
            {pageLoadFailedText()}
          </Alert>
        ) : (
          <SignedInBrowsers firstPage={browsers} />
        )}
      </LabelledSection>
      <LabelledSection
        title="Access tokens"
        help="Let your scripts call PaperStack's API as you, with only the scopes you pick. Treat each token like a password."
      >
        {tokens === 'failed' ? (
          <Alert title="Your access tokens could not be loaded">{pageLoadFailedText()}</Alert>
        ) : (
          <AccessTokens
            firstPage={tokens}
            scopes={scopeChoices(signedIn)}
            email={signedIn.user.email}
            you={{ name: signedIn.user.name, role: signedIn.membership.role }}
          />
        )}
      </LabelledSection>
      {can(signedIn, 'documents.download') && <YourExports />}
      <EmailAddressSection user={signedIn.user} />
    </AppFrame>
  );
}
