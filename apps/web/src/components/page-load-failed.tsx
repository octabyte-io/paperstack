import { Alert } from '@paperstack/ui/components/alert';
import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { pageLoadFailedText } from '@/page-load';

/**
 * A page whose content could not be loaded: its heading (`title`), what could not be loaded
 * (`problem`, such as "The team could not be loaded"), and what to do about it.
 */
export function PageLoadFailed({ title, problem }: { title: string; problem: string }) {
  return (
    <>
      <PageHeader title={title} />
      <PageBody>
        <Alert title={problem}>{pageLoadFailedText()}</Alert>
      </PageBody>
    </>
  );
}
