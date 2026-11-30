import { Alert } from '@paperstack/ui/components/alert';
import { CodeTag } from '@paperstack/ui/components/code-tag';

/**
 * The warning shown when the page was opened on another address than the public address: links in
 * emails won't point where the user is now. Nothing when the two match.
 */
export function AddressMismatch({ publicUrl, openedOn }: { publicUrl: string; openedOn: string }) {
  if (new URL(publicUrl).origin === openedOn) return null;
  return (
    <Alert tone="warning" title="Links in emails will point somewhere else">
      Links in emails will point to {publicUrl}, but you&apos;re using {openedOn}. If that&apos;s
      wrong, change <CodeTag>PUBLIC_URL</CodeTag> in .env and restart.
    </Alert>
  );
}
