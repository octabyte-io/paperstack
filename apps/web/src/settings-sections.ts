import { type Action, can, type SignedIn } from '@/signed-in';

/**
 * The sections of Settings, in the order the section list shows them, each with the action its page
 * is gated on (the one its api endpoints name). The list and each page both ask `mayOpenSettings`,
 * so a section shows in the list exactly when its page opens.
 */
const settingsSections = [
  {
    section: 'organization',
    label: 'Organization',
    href: '/settings/organization',
    action: 'organization.editSettings',
  },
  { section: 'email', label: 'Email', href: '/settings/email', action: 'email.sendTest' },
  { section: 'fields', label: 'Fields', href: '/settings/fields', action: 'fields.manage' },
  { section: 'audit-log', label: 'Audit log', href: '/settings/audit-log', action: 'audit.view' },
  {
    section: 'access-tokens',
    label: 'Access tokens',
    href: '/settings/access-tokens',
    action: 'accessTokens.manageAll',
  },
  { section: 'plugins', label: 'Plugins', href: '/settings/plugins', action: 'plugins.manage' },
  { section: 'system', label: 'System', href: '/settings/system', action: 'system.view' },
] as const satisfies readonly { section: string; label: string; href: string; action: Action }[];

/** A section of Settings, at `/settings/<section>`. */
export type SettingsSection = (typeof settingsSections)[number]['section'];

/** Whether the signed-in person may open `section`; its page shows "no access" otherwise. */
export function mayOpenSettings(signedIn: SignedIn | undefined, section: SettingsSection): boolean {
  const entry = settingsSections.find((each) => each.section === section);
  return entry !== undefined && can(signedIn, entry.action);
}

/** The sections of Settings the signed-in person may open, in order. */
export function settingsSectionsFor(signedIn: SignedIn | undefined) {
  return settingsSections.filter(({ section }) => mayOpenSettings(signedIn, section));
}
