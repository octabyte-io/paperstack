'use client';

import { coreLicense } from '@paperstack/core-license';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { MenuLink } from '@paperstack/ui/components/menu-link';
import { ChevronRight, FileText, Package, Scale } from 'lucide-react';
import type { ReactNode } from 'react';
import { guideLink } from '@/guide-link';
import packageJson from '../../../package.json';

/**
 * One link of the panel's list: to the public Licenses page or a part of it, or, with `newTab`, to a
 * guide page, opened in a new tab and marked so.
 */
function AboutLink({
  href,
  icon,
  newTab,
  children,
}: {
  href: string;
  icon: ReactNode;
  newTab?: boolean;
  children: string;
}) {
  return (
    <MenuLink
      href={href}
      icon={icon}
      newTab={newTab}
      end={<ChevronRight aria-hidden className="size-4 text-ink-3" strokeWidth={1.75} />}
    >
      {children}
    </MenuLink>
  );
}

/**
 * What PaperStack this is, for anyone signed in, on the floating panel from the right: the version
 * (the footer's), the core license's lines and links to the public Licenses page, the guides'
 * Licensing page (at the running version's tag, in a new tab) and the third-party notices. Only PaperStack's own terms: no plugin's license is shown.
 */
export function AboutPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <FloatingPanel
      open={open}
      onClose={onClose}
      label="About PaperStack"
      title="About PaperStack"
      closeLabel="Close About PaperStack"
    >
      <div className="rounded-ctl border border-line bg-surface p-4">
        <p className="text-base font-semibold tracking-tight">PaperStack v{packageJson.version}</p>
        <p className="mt-2 text-sm text-ink-2">{coreLicense.conversionLine}</p>
        <p className="mt-1 text-sm text-ink-3">{coreLicense.copyrightLine}</p>
      </div>
      <nav aria-label="Licenses" className="mt-3">
        <AboutLink
          href="/licenses"
          icon={<FileText aria-hidden className="size-4 text-ink-2" strokeWidth={1.75} />}
        >
          License
        </AboutLink>
        <AboutLink
          href={guideLink('licensing.md')}
          newTab
          icon={<Scale aria-hidden className="size-4 text-ink-2" strokeWidth={1.75} />}
        >
          What the license means
        </AboutLink>
        <AboutLink
          href="/licenses#third-party"
          icon={<Package aria-hidden className="size-4 text-ink-2" strokeWidth={1.75} />}
        >
          Open-source software used
        </AboutLink>
      </nav>
    </FloatingPanel>
  );
}
