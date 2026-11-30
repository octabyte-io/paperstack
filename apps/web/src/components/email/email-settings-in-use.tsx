import { type SettingLine, SettingsList } from '@paperstack/ui/components/settings-list';
import { ShieldCheck } from 'lucide-react';
import type { EmailSettings } from '@/email-settings-data';

/** Each email setting as one read-only line, tagged with the env var it comes from. */
function settingLines(settings: EmailSettings): SettingLine[] {
  const port = String(settings.port);
  return [
    { label: 'Server', value: settings.host, tag: 'SMTP_HOST' },
    { label: 'Security', value: settings.security, tag: 'SMTP_SECURITY' },
    {
      label: 'Port',
      value: settings.portIsDefault ? `${port} (default)` : port,
      tag: 'SMTP_PORT',
    },
    { label: 'Username', value: settings.username ?? 'None', tag: 'SMTP_USERNAME' },
    { label: 'Password', value: settings.passwordSet ? 'Set' : 'Not set', tag: 'SMTP_PASSWORD' },
    {
      label: 'Sender',
      value: `${settings.fromName} <${settings.fromAddress}>`,
      tag: 'SMTP_FROM_ADDRESS',
    },
    {
      label: 'Skip certificate check',
      value: settings.tlsSkipVerify ? 'Yes' : 'No',
      tag: 'SMTP_TLS_SKIP_VERIFY',
    },
    { label: 'Links point to', value: settings.publicUrl, tag: 'PUBLIC_URL' },
  ];
}

/** The email settings the api read from `.env`, read-only; the password only as "Set" or "Not set". */
export function EmailSettingsInUse({ settings }: { settings: EmailSettings }) {
  return (
    <div className="space-y-3">
      <SettingsList lines={settingLines(settings)} />
      <p className="flex items-center gap-1.5 text-label text-ink-3">
        <ShieldCheck className="size-3.5 shrink-0" strokeWidth={1.75} />
        The password is never shown.
      </p>
    </div>
  );
}
