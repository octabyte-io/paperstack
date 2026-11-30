import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { AuditLog } from '@/components/audit/audit-log';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { TimeZoneCookie } from '@/components/time-zone-cookie';
import { loadAuditLogPage } from '@/audit-log-data';
import { entryAddress, linkedEntryId } from '@/audit-log-address';
import { auditFilterAddress, readAuditFilter } from '@/audit-log-filter';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { getSignedIn } from '@/signed-in';
import { timeZoneOf } from '@/time-zone';

export const metadata: Metadata = { title: 'Audit log · PaperStack' };

// The organization's audit log, for a role with `audit.view` (Owner and Admin); anyone else gets
// the "no access" screen here, at this address. The api has the last word: a role changed
// meanwhile gets `403 not_allowed`, and the same screen. The address holds the filters (see
// audit-log-filter.ts) and `?entry=<id>` opens that entry's details panel. The page gate only lets
// signed-in users here, so `signedIn` is always there.
export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const linkedId = linkedEntryId(query);
  const filter = readAuditFilter(query);
  const [signedIn, incoming] = await Promise.all([getSignedIn(), headers()]);
  const page = await loadIfAllowed(mayOpenSettings(signedIn, 'audit-log'), () =>
    loadAuditLogPage(filter, linkedId),
  );
  if (page.kind === 'signed-out' || !signedIn) {
    redirect(signInAddress(entryAddress(auditFilterAddress(filter), linkedId), true));
  }
  // A first visit has no time zone cookie yet: the days were judged in UTC.
  const judgedInUtc =
    timeZoneOf(incoming.get('cookie')) === undefined &&
    (filter.from !== undefined || filter.to !== undefined);
  return (
    <AppFrame signedIn={signedIn} current="settings" section="audit-log">
      <TimeZoneCookie refresh={judgedInUtc} />
      {page.kind === 'loaded' ? (
        <AuditLog
          filter={filter}
          firstPage={page.data.firstPage}
          linked={page.data.linked}
          starter={page.data.starter}
          doer={page.data.doer}
        />
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Audit log" problem="The audit log could not be loaded" />
      )}
    </AppFrame>
  );
}
