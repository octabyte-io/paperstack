import { Alert } from '@paperstack/ui/components/alert';
import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { ExportOrganization } from '@/components/exports/export-organization';
import { OrganizationForm } from '@/components/settings/organization-form';
import type { OrganizationSettings as Organization } from '@/organization-form-state';
import { pageLoadFailedText } from '@/page-load';

/**
 * The Settings › Organization page's content: its header and the form with the organization's
 * logo, name and slug, or a calm alert when the api didn't answer (`'failed'`); then, for a role
 * that may (`mayExportOrganization`: the Owner and Admins), the whole-organization export.
 */
export function OrganizationSettings({
  organization,
  mayExportOrganization,
}: {
  organization: Organization | 'failed';
  mayExportOrganization: boolean;
}) {
  return (
    <>
      <PageHeader
        trail={['Settings']}
        title="Organization"
        description="The name and logo everyone in your organization sees in PaperStack."
      />
      {organization === 'failed' ? (
        <PageBody>
          <Alert title="The organization settings could not be loaded">
            {pageLoadFailedText()}
          </Alert>
        </PageBody>
      ) : (
        <OrganizationForm saved={organization} />
      )}
      {mayExportOrganization && <ExportOrganization />}
    </>
  );
}
