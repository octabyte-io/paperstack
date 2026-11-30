'use client';

import { Button } from '@paperstack/ui/components/button';
import { Archive } from 'lucide-react';
import { useId } from 'react';
import { useExport } from '@/components/exports/export-provider';

/**
 * Settings › Organization's "Export whole organization" section, for the Owner and Admins (the
 * page shows it only to a role holding `organization.export`): what the ZIP holds, and the button
 * opening the Export dialog for the whole organization. Nothing for someone who may not export.
 */
export function ExportOrganization() {
  const openExport = useExport();
  const headingId = useId();
  if (!openExport) return null;
  return (
    <section aria-labelledby={headingId} className="border-t border-line">
      <div className="max-w-xl space-y-3 p-5">
        <h2 id={headingId} className="text-sm font-semibold">
          Export whole organization
        </h2>
        <p className="text-sm text-ink-2">
          One ZIP with every document&apos;s files in their folders, their versions and a
          spreadsheet of titles, tags and field values, to open on any computer without PaperStack.
          Documents in the trash are left out. Only the Owner and Admins see this.
        </p>
        <Button
          onClick={() => {
            openExport({ scope: 'organization' });
          }}
        >
          <Archive aria-hidden />
          Export whole organization…
        </Button>
      </div>
    </section>
  );
}
