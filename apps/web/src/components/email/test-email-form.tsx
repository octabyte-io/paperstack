'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { TextField } from '@paperstack/ui/components/text-field';
import { LoaderCircle, Send } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { createApiClient } from '@/lib/api/client';
import { type TestEmailResult, testEmailResult } from '@/test-email-result';
import { SendFailureBox } from './send-failure';

/** Sends one test email to `to` with `POST /api/v1/email/test`, and says what the form shows next. */
async function sendTestEmail(to: string): Promise<TestEmailResult> {
  try {
    const { data, error, response } = await createApiClient().POST('/api/v1/email/test', {
      body: { to },
    });
    return testEmailResult(data, error, response.headers.get('retry-after'));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return testEmailResult(undefined, undefined);
  }
}

/**
 * The test email form: "Send to" filled with the user's own email (they can type another), one
 * Send button, busy while sending, and the result of the last send under it. The browser only gets
 * HTML hints (`noValidate`): the api is the judge.
 */
export function TestEmailForm({ ownEmail }: { ownEmail: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestEmailResult>();

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const to = new FormData(event.currentTarget).get('to');
    setBusy(true);
    setResult(undefined);
    void sendTestEmail(typeof to === 'string' ? to : '').then((next) => {
      setResult(next);
      setBusy(false);
    });
  };

  const banner = result?.banner;
  return (
    <div className="space-y-4">
      <form
        noValidate
        onSubmit={onSubmit}
        className="flex flex-col gap-3 sm:flex-row sm:items-start"
      >
        <TextField
          name="to"
          type="email"
          label="Send to"
          hint="Your own email. You can type another one."
          defaultValue={ownEmail}
          error={result?.fieldError}
          disabled={busy}
          required
          maxLength={254}
          autoCapitalize="none"
          spellCheck={false}
          className="flex-1"
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={busy}
          focusableWhenDisabled
          className="sm:mt-6"
        >
          {busy ? <LoaderCircle className="animate-spin" /> : <Send />}
          {busy ? 'Sending…' : 'Send'}
        </Button>
      </form>
      {banner && (
        <Alert tone={banner.tone} title={banner.title}>
          {banner.text}
        </Alert>
      )}
      {result?.failure && <SendFailureBox failure={result.failure} />}
    </div>
  );
}
