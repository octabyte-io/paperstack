import { Alert } from '@paperstack/ui/components/alert';
import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { AddressMismatch } from '@/components/email/address-mismatch';
import { EmailOff } from '@/components/email/email-off';
import { EmailSettingsInUse } from '@/components/email/email-settings-in-use';
import { TestEmailForm } from '@/components/email/test-email-form';
import { LearnMore } from '@/components/learn-more';
import type { EmailPageData } from '@/email-settings-data';
import { learnMore } from '@/learn-more';
import { pageLoadFailedText } from '@/page-load';

/**
 * The Settings › Email page's content: the test email and the settings in use while email is set
 * up, how to set it up while it is off, or a calm alert when the api didn't answer (`'failed'`).
 */
export function EmailSettings({
  page,
  ownEmail,
}: {
  page: EmailPageData | 'failed';
  /** The signed-in user's address, offered as the test email's recipient. */
  ownEmail: string;
}) {
  return (
    <>
      <PageHeader
        trail={['Settings']}
        title="Email"
        description={
          <>
            PaperStack uses email for invites, password resets and address checks.{' '}
            <LearnMore target={learnMore.email} />
          </>
        }
      />
      {page === 'failed' ? (
        <PageBody>
          <Alert title="The email settings could not be loaded">{pageLoadFailedText()}</Alert>
        </PageBody>
      ) : page.email.setUp ? (
        <>
          <LabelledSection
            title="Send a test email"
            help="Checks the settings below by really sending one email."
          >
            <div className="space-y-4">
              <AddressMismatch publicUrl={page.email.settings.publicUrl} openedOn={page.openedOn} />
              <TestEmailForm ownEmail={ownEmail} />
            </div>
          </LabelledSection>
          <LabelledSection
            title="Settings in use"
            help="Read from the .env file when PaperStack started. Edit .env and restart to change them."
          >
            <EmailSettingsInUse settings={page.email.settings} />
          </LabelledSection>
        </>
      ) : (
        <LabelledSection title="Email is off" help="Nothing can be emailed until it is set up.">
          <EmailOff />
        </LabelledSection>
      )}
    </>
  );
}
