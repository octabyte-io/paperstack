import { coreLicense } from '@paperstack/core-license';
import { Card } from '@paperstack/ui/components/card';
import { FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import packageJson from '../../../package.json';
import { releaseSourceArchive } from '@/source-archive';

const linkClass =
  'rounded-sm text-accent underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none';

/** One link of the list under "Open-source software used", with a line saying what it holds. */
function FileLink({ href, title, children }: { href: string; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 py-2.5">
      <FileText aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
      <div className="min-w-0">
        <a href={href} className={`${linkClass} font-medium break-words`}>
          {title}
        </a>
        <p className="mt-0.5 text-sm text-ink-3">{children}</p>
      </div>
    </li>
  );
}

/**
 * The public Licenses page: the core license (its name, the two-year conversion, the copyright line
 * and its full `text`), then the third-party notices of both images and this version's source
 * archive.
 */
export function LicensesScreen({ text }: { text: string }) {
  const { version } = packageJson;
  return (
    <Card className="mx-auto max-w-3xl overflow-hidden">
      <div className="px-5 pt-5 pb-4">
        <h1 className="text-xl font-semibold tracking-tight">Licenses</h1>
        <p className="mt-0.5 text-sm text-ink-2">
          PaperStack&apos;s own license, and the open-source software it is built on.
        </p>
      </div>

      <section aria-labelledby="core-license" className="border-t border-line px-5 py-5">
        <h2 id="core-license" className="text-sm font-semibold">
          PaperStack v{version} · {coreLicense.name}
        </h2>
        <p className="mt-1 text-sm text-ink-2">{coreLicense.conversionLine}</p>
        <p className="mt-0.5 text-sm text-ink-3">{coreLicense.copyrightLine}</p>
        <pre className="mt-4 max-h-[28rem] overflow-auto rounded-ctl border border-line bg-surface-2 p-3 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-ink-2">
          {text}
        </pre>
        <p className="mt-2 text-sm">
          <a href="/license.txt" className={linkClass}>
            Open the license as a text file
          </a>
        </p>
      </section>

      <section aria-labelledby="third-party" className="border-t border-line px-5 py-5">
        <h2 id="third-party" className="text-sm font-semibold">
          Open-source software used
        </h2>
        <p className="mt-1 text-sm text-ink-2">
          PaperStack is built on other people&apos;s software. Each image lists every part it ships,
          with its license and notices.
        </p>
        <ul className="mt-2 divide-y divide-line text-sm">
          <FileLink href="/third-party-notices.txt" title="Web app third-party notices">
            What the web image ships.
          </FileLink>
          <FileLink href="/api/third-party-notices.txt" title="API third-party notices">
            What the api image ships.
          </FileLink>
          <FileLink href={releaseSourceArchive(version)} title={`Source archive for v${version}`}>
            The source code of every GPL, LGPL and MPL part of this version, on its release.
          </FileLink>
        </ul>
      </section>
    </Card>
  );
}
