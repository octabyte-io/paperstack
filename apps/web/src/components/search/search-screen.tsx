import { Alert } from '@paperstack/ui/components/alert';
import { PageBody } from '@paperstack/ui/components/page-body';
import { redirect } from 'next/navigation';
import { SearchFilters } from '@/components/search/search-filters';
import { SearchResults } from '@/components/search/search-results';
import { SearchWordsCard } from '@/components/search/search-words-card';
import { TooManySearches } from '@/components/search/too-many-searches';
import { TimeZoneCookie } from '@/components/time-zone-cookie';
import { linkAddress, readAddressLink } from '@/document-link';
import { searchAddress } from '@/search-address';
import { loadWordFields } from '@/word-fields-data';
import { loadSearchPage } from '@/search-page-data';
import { signInAddress } from '@/sign-in-address';
import { documentAccess, type SignedIn } from '@/signed-in';
import { loadEveryTag } from '@/tag-list';
import { loadEveryUser } from '@/user-list';
import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import { rateLimitMet } from '@/lib/api/rate-limited';
import { settings } from '@/settings';
import { pageLoadFailedText } from '@/page-load';

/**
 * The results for the search words `words`, once the api answered: the list, a card listing every
 * word the api didn't understand, the api's message when it refused the words (too long), how
 * long to wait (with Try again) when the flood limit refused the search, or a note when the
 * results could not be loaded. The viewer's time zone is kept in a cookie, for the
 * api to judge days by; a first visit, judged in UTC, loads again in the viewer's zone when the
 * words held a date.
 * `?document=<id>` in `addressParams` opens that document's details panel over the results (and its viewer
 * with `&preview`, or `&preview=<number>` for an older version), as on the Documents page; the
 * panel offers what `signedIn` may do. A session that ended meanwhile goes to sign-in, coming back
 * here.
 */
export async function LoadedResults({
  words,
  addressParams,
  signedIn,
}: {
  words: string;
  addressParams: Record<string, string | string[] | undefined>;
  signedIn: SignedIn;
}) {
  const link = readAddressLink(addressParams);
  const data = await loadSearchPage(words, link.id);
  if (data === 'signed-out') redirect(signInAddress(linkAddress(searchAddress(words), link), true));
  if (data !== 'failed' && 'tooManySearches' in data)
    return <TooManySearches retryAfter={data.tooManySearches.retryAfter} />;
  if (data !== 'failed' && 'problems' in data)
    return (
      <>
        <TimeZoneCookie />
        <SearchWordsCard words={words} problems={data.problems} />
      </>
    );
  if (data === 'failed' || 'refused' in data)
    return (
      <PageBody>
        {data === 'failed' ? (
          <Alert title="Results could not be loaded">{pageLoadFailedText()}</Alert>
        ) : (
          <Alert tone="info" title={data.refused} />
        )}
      </PageBody>
    );
  // A first visit has no time zone cookie yet: dates were judged in UTC.
  const judgedInUtc =
    data.timeZone === undefined &&
    data.firstPage.words.some((word) => word.kind === 'key' && word.value.kind === 'dates');
  return (
    <>
      <TimeZoneCookie refresh={judgedInUtc} />
      <SearchResults
        words={words}
        timeZone={data.timeZone}
        firstPage={data.firstPage}
        folders={data.folders}
        limits={data.limits}
        topLevel={signedIn.topLevel}
        {...documentAccess(signedIn)}
        linked={data.linked}
        linkedPreview={link.preview}
        linkedVersion={link.version}
      />
    </>
  );
}

/**
 * The search page's filter buttons, once the organization's tags, users, fields and the users its
 * user fields may name (deactivated ones too) are loaded (asked on the private network, as the
 * visitor); the Uploaded by menu offers every user but `signedIn` after "Me", and the Fields menu's
 * walk offers `signedIn` as "Me". They still show, saying so in a menu, when its list could not be
 * loaded.
 */
export async function LoadedFilters({ signedIn }: { signedIn: SignedIn }) {
  const api = createApiClient(settings().API_INTERNAL_URL);
  const asVisitor = await visitorRequest();
  const [tags, users, words] = await Promise.all([
    loadEveryTag(api, asVisitor),
    loadEveryUser(api, asVisitor),
    loadWordFields(api, asVisitor),
  ]);
  return (
    <SearchFilters
      tags={typeof tags === 'string' ? 'failed' : tags}
      teammates={
        typeof users === 'string' ? 'failed' : users.filter(({ id }) => id !== signedIn.user.id)
      }
      fields={words.fields}
      users={words.users}
      me={documentAccess(signedIn).me}
      tooManyRequests={rateLimitMet()}
    />
  );
}
