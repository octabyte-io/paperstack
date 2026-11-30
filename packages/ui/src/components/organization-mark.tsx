import { OrganizationLogo } from '@paperstack/ui/components/organization-logo';

/**
 * How the frame's top-left corner shows an organization: its logo tile, its name and a small
 * "PaperStack" line under the name. The name truncates rather than hides; the "PaperStack" line
 * hides on the smallest screens.
 */
export function OrganizationMark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <OrganizationLogo name={name} logoUrl={logoUrl} />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-semibold tracking-tight">{name}</span>
        <span className="text-xs text-ink-3 max-[359px]:hidden">PaperStack</span>
      </span>
    </span>
  );
}
