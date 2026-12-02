import { Alert } from '@paperstack/ui/components/alert';
import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import Link from 'next/link';

/**
 * The document page of a document that isn't there for the person: one they can't see, one in the
 * trash, or none at all. The same calm note a link to such a document gets on the Documents page.
 */
export function DocumentNotFound() {
  return (
    <>
      <PageHeader title="Document not found" />
      <PageBody>
        <Alert tone="info" title="This document isn't available. It may have been deleted.">
          <Link href="/" className="font-medium text-accent hover:underline">
            Go to Documents
          </Link>
        </Alert>
      </PageBody>
    </>
  );
}
