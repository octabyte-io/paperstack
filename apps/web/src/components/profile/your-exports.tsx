import { buttonVariants } from '@paperstack/ui/components/button';
import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { Archive } from 'lucide-react';
import Link from 'next/link';

/** The Profile's Exports section: the link "Your exports" to the person's own exports at `/exports`. */
export function YourExports() {
  return (
    <LabelledSection
      title="Exports"
      help="The ZIPs you exported, each kept 7 days after it is ready. Only you can download yours."
    >
      <Link href="/exports" className={buttonVariants({ size: 'sm' })}>
        <Archive />
        Your exports
      </Link>
    </LabelledSection>
  );
}
