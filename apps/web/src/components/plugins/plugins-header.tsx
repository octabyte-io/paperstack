import { PageHeader } from '@paperstack/ui/components/page-header';
import { LearnMore } from '@/components/learn-more';
import { learnMore } from '@/learn-more';

/** Settings → Plugins' heading: what the page holds, and "Learn more" to its User guide page. */
export function PluginsHeader() {
  return (
    <PageHeader
      trail={['Settings']}
      title="Plugins"
      description={
        <>
          Extra features from the plugins folder, each with the scopes it asks for.{' '}
          <LearnMore target={learnMore.plugins} />
        </>
      }
    />
  );
}
