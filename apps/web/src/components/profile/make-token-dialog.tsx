'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { Check, Copy, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { curlExample, type NewAccessToken, type ScopeChoice } from '@/access-tokens';
import { MakeTokenFields } from '@/components/profile/make-token-fields';
import { useMakeToken } from '@/components/profile/use-make-token';
import { copyToClipboard } from '@/clipboard';

const formId = 'make-token-form';

/** Whether the token was copied yet: not tried, done, or refused by the browser. */
type Copied = 'no' | 'yes' | 'refused';

/**
 * The copy-once screen: the token itself, which is never shown again, with Copy, the warning and a
 * `curl` call to try it with on this address.
 */
function CopyOnce({
  made,
  copied,
  onCopy,
}: {
  made: NewAccessToken;
  copied: Copied;
  onCopy: () => void;
}) {
  return (
    <div className="mx-4 space-y-4 rounded-panel border border-line bg-surface p-4">
      <Alert tone="warning" title="You’ll only see this token once">
        Copy it now and keep it somewhere safe, such as a password manager. PaperStack keeps only a
        fingerprint of it, so it can’t show it again.
      </Alert>
      <div>
        <p className="text-sm font-medium">{made.name}</p>
        <div className="mt-1.5 flex items-center gap-2 rounded-ctl border border-line bg-surface-2 p-2">
          <code className="min-w-0 flex-1 font-mono text-xs break-all select-all">
            {made.token}
          </code>
          <Button size="sm" variant="primary" onClick={onCopy}>
            {copied === 'yes' ? <Check /> : <Copy />}
            {copied === 'yes' ? 'Copied' : 'Copy'}
          </Button>
        </div>
        {copied === 'refused' && (
          <p role="alert" className="mt-1.5 text-label text-danger">
            Your browser didn’t let PaperStack copy it. Select the token and copy it yourself.
          </p>
        )}
      </div>
      <div>
        <p className="text-sm font-medium">Try it</p>
        <p className="mt-0.5 text-label text-ink-2">Lists your documents from a terminal.</p>
        <pre className="mt-1.5 overflow-x-auto rounded-ctl border border-line bg-surface-2 p-2 font-mono text-xs">
          <code>{curlExample(window.location.origin, made.token)}</code>
        </pre>
      </div>
    </div>
  );
}

/**
 * The Make token pop-up: the form, then on success the copy-once screen in its place, where Done
 * (or closing) stays held until Copy was pressed. The token itself lives only in this pop-up and
 * is gone once it closes; `onMade` gets the new token as soon as it is made.
 */
export function MakeTokenDialog({
  scopes,
  email,
  onMade,
  onClose,
}: {
  scopes: ScopeChoice[];
  email: string;
  onMade: (made: NewAccessToken) => void;
  onClose: () => void;
}) {
  const [made, setMade] = useState<NewAccessToken>();
  const [copied, setCopied] = useState<Copied>('no');
  const form = useMakeToken((token) => {
    setMade(token);
    onMade(token);
  });
  const close = () => {
    setMade(undefined);
    onClose();
  };

  const banner = form.failure?.banner;
  if (made) {
    return (
      <SheetDialog
        open
        title="Copy your access token"
        busy={copied === 'no'}
        onClose={close}
        footer={
          <Button
            variant="primary"
            disabled={copied === 'no'}
            focusableWhenDisabled
            onClick={close}
          >
            Done
          </Button>
        }
      >
        <CopyOnce
          made={made}
          copied={copied}
          onCopy={() => {
            void copyToClipboard(made.token).then((done) => {
              setCopied(done ? 'yes' : 'refused');
            });
          }}
        />
      </SheetDialog>
    );
  }
  return (
    <SheetDialog
      open
      title="Make an access token"
      description="Lets a script call PaperStack's API as you."
      busy={form.busy}
      onClose={close}
      footer={
        <>
          <Button disabled={form.busy} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={form.busy}
            focusableWhenDisabled
          >
            {form.busy && <LoaderCircle className="animate-spin" />}
            Make token
          </Button>
        </>
      }
    >
      {banner && (
        <div className="mb-4 px-4">
          <Alert tone={banner.tone} title={banner.title}>
            {banner.text}
          </Alert>
        </div>
      )}
      <MakeTokenFields id={formId} form={form} scopes={scopes} email={email} />
    </SheetDialog>
  );
}
