import { CodeTag } from '@paperstack/ui/components/code-tag';
import { MailX } from 'lucide-react';

/** The short `.env` example shown while email is off. */
const envExample = `PUBLIC_URL=https://docs.acme.com
SMTP_HOST=smtp.fastmail.com
SMTP_SECURITY=starttls
SMTP_USERNAME=docs@acme.com
SMTP_PASSWORD=your-app-password
SMTP_FROM_ADDRESS=docs@acme.com`;

/** What the Email settings page says while email is off: how to turn it on in `.env`. */
export function EmailOff() {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-ctl bg-hover text-ink-2">
          <MailX className="size-4" strokeWidth={1.75} />
        </span>
        <p className="text-sm text-ink-2">
          Add your mail server to the <span className="font-medium text-ink">.env</span> file next
          to <span className="font-medium text-ink">compose.yaml</span>, then restart PaperStack.
          For example:
        </p>
      </div>
      <pre className="overflow-x-auto rounded-ctl border border-line bg-surface-2 p-3 font-mono text-xs leading-5 text-ink-2">
        {envExample}
      </pre>
      <p className="text-label text-ink-3">
        <CodeTag>SMTP_HOST</CodeTag> is the switch: email is on once it is set and PaperStack has
        restarted.
      </p>
    </div>
  );
}
