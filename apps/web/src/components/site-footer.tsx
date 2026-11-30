import Link from 'next/link';
import packageJson from '../../package.json';

/**
 * The line under pages outside the app: the version, self-hosted, and links to the Licenses page and
 * System status.
 */
export function SiteFooter() {
  return (
    <>
      PaperStack v{packageJson.version} · self-hosted ·{' '}
      <Link href="/licenses" className="whitespace-nowrap hover:text-ink">
        Licenses
      </Link>{' '}
      ·{' '}
      <Link href="/status" className="whitespace-nowrap hover:text-ink">
        System status
      </Link>
    </>
  );
}

/** {@link SiteFooter} at the foot of a page inside the app frame, such as the open status page. */
export function PageFooter() {
  return (
    <footer className="border-t border-line px-5 py-4 text-center text-xs text-ink-3">
      <SiteFooter />
    </footer>
  );
}
