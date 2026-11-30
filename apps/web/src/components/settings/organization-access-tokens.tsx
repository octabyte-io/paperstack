'use client';

import { Avatar } from '@paperstack/ui/components/avatar';
import { buttonVariants } from '@paperstack/ui/components/button';
import { Fact } from '@paperstack/ui/components/facts';
import { InlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { Ban, History, KeyRound, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Revoker } from '@/access-token-changes';
import type { ActionNote } from '@/action-note';
import { useApiAction } from '@/components/api-action';
import { EmptyNote } from '@/components/empty-note';
import { AccessTokenSummary, EndedTokenNote } from '@/components/profile/access-token-details';
import { AccessTokenRow, TokenTableHead } from '@/components/profile/access-token-row';
import { RevokeAccessToken } from '@/components/profile/change-access-token';
import { MoreTokens, TokenPanel, useOpenToken } from '@/components/profile/token-panel';
import { TokenPersonMenu } from '@/components/settings/token-person-menu';
import { ActionNoteAlert } from '@/components/team/team-action';
import { usePagedList } from '@/components/use-paged-list';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import {
  groupByPerson,
  type OrganizationAccessToken,
  type OrganizationAccessTokenPage,
  organizationTokensAddress,
  revokeAllOutcome,
  type TokenPerson,
  tokenActivityAddress,
  withAllRevoked,
} from '@/organization-access-tokens';

/** "See its activity": the audit log filtered to what was done with `token`. */
function SeeItsActivity({ token, className }: { token: { id: string }; className: string }) {
  return (
    <Link href={tokenActivityAddress(token.id)} className={className}>
      <History aria-hidden className="size-3.5" />
      See its activity
    </Link>
  );
}

/**
 * The last cell of a token's row: "See its activity" and, while it works, "Revoke…" asking in
 * place. Clicks here never open the details panel.
 */
function RowLinks({
  token,
  you,
  onRevoked,
}: {
  token: OrganizationAccessToken;
  you: Revoker;
  onRevoked: (token: OrganizationAccessToken) => void;
}) {
  const [note, setNote] = useState<ActionNote>();
  return (
    // The row around it opens the details panel on a click; what is clicked here acts instead.
    <div
      className="flex flex-col items-start gap-2"
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      <SeeItsActivity
        token={token}
        className="inline-flex items-center gap-1 rounded-sm whitespace-nowrap text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
      />
      {token.status === 'working' && (
        <RevokeAccessToken
          token={token}
          you={you}
          anyones
          compact
          onRevoked={onRevoked}
          onNote={setNote}
        />
      )}
      <ActionNoteAlert note={note} />
    </div>
  );
}

/** The person a filtered list shows, and "Revoke all…" for their working tokens. */
function PersonCard({ person, onRevokedAll }: { person: TokenPerson; onRevokedAll: () => void }) {
  const [note, setNote] = useState<ActionNote>();
  const { busy, run } = useApiAction(
    (api) =>
      api.DELETE('/api/v1/organization/access-tokens', {
        params: { query: { person: person.membershipId } },
      }),
    revokeAllOutcome,
    (outcome) => {
      if (outcome.kind === 'revoked') {
        setNote(undefined);
        onRevokedAll();
      } else setNote(outcome.note);
    },
  );
  return (
    <section
      aria-label={person.name}
      className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4 sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={person.name} />
        <div className="min-w-0">
          <p className="truncate font-medium">{person.name}</p>
          <p className="truncate text-xs text-ink-3">{person.email}</p>
        </div>
      </div>
      <div className="space-y-3 sm:w-80">
        <InlineConfirm
          label="Revoke all…"
          icon={<Ban aria-hidden />}
          question={`Revoke all of ${person.name}’s tokens?`}
          confirmLabel="Revoke all"
          backLabel="Keep tokens"
          busy={busy}
          danger
          onConfirm={run}
        >
          <p>Every script using one of their working tokens is refused at once.</p>
          <p>They get one email listing them. This can't be undone.</p>
        </InlineConfirm>
        <ActionNoteAlert note={note} />
      </div>
    </section>
  );
}

/** The details panel's contents for one token: whose it is, its facts and what can be done. */
function OrganizationTokenDetails({
  token,
  you,
  onRevoked,
}: {
  token: OrganizationAccessToken;
  you: Revoker;
  onRevoked: (token: OrganizationAccessToken) => void;
}) {
  const [note, setNote] = useState<ActionNote>();
  return (
    <>
      <AccessTokenSummary
        token={token}
        facts={
          <Fact name="Person">
            {token.person.name}
            <span className="block text-xs break-all text-ink-3">{token.person.email}</span>
          </Fact>
        }
      />
      <div className="mt-4 space-y-3">
        <SeeItsActivity
          token={token}
          className={buttonVariants({ size: 'lg', className: 'w-full' })}
        />
        {token.status === 'working' ? (
          <RevokeAccessToken
            token={token}
            you={you}
            anyones
            onRevoked={onRevoked}
            onNote={setNote}
          />
        ) : (
          <EndedTokenNote what="revoked" />
        )}
        <ActionNoteAlert note={note} />
      </div>
    </>
  );
}

/** The page of everyone's tokens after `cursor`, for one person when given, or why not. */
async function loadPageAfter(
  cursor: string,
  person: string | undefined,
): Promise<OrganizationAccessTokenPage | string | undefined> {
  const { data, error } = await createApiClient().GET('/api/v1/organization/access-tokens', {
    params: { query: person === undefined ? { cursor } : { cursor, person } },
  });
  return data ?? rateLimitedText(error);
}

/** One loaded token and the loaded page it came on, for grouping. */
type Row = OrganizationAccessToken & { loadedOn: number };

const onPage = (page: OrganizationAccessTokenPage, loadedOn: number) => ({
  ...page,
  items: page.items.map((token) => ({ ...token, loadedOn })),
});

/**
 * Settings → Access tokens, for the Owner and Admins: every token in the organization, newest made
 * first and grouped by person within the loaded rows (a later "Show more" page starts its own
 * groups), never the tokens themselves. The Person menu (from `people`) filters to one `person`,
 * whose list then offers "Revoke all…". Each token links to its activity in the audit log;
 * clicking one opens its details in the floating panel from the right, where it can be revoked.
 * `you` names the Owner or Admin as a revoker.
 */
export function OrganizationAccessTokens({
  firstPage,
  people,
  person,
  you,
}: {
  firstPage: OrganizationAccessTokenPage;
  people: readonly TokenPerson[];
  person: TokenPerson | undefined;
  you: Revoker;
}) {
  const router = useRouter();
  const [pagesLoaded, setPagesLoaded] = useState(1);
  const paged = usePagedList<Row>(onPage(firstPage, 0), async (cursor) => {
    const next = await loadPageAfter(cursor, person?.membershipId);
    if (typeof next !== 'object') return next;
    setPagesLoaded((count) => count + 1);
    return onPage(next, pagesLoaded);
  });
  const { list, setList } = paged;
  const panel = useOpenToken(list.items);
  const { opened } = panel;
  const replace = (changed: OrganizationAccessToken[]) => {
    const byId = new Map(changed.map((token) => [token.id, token]));
    setList((shown) => ({
      ...shown,
      items: shown.items.map((row) => {
        const token = byId.get(row.id);
        return token ? { ...token, loadedOn: row.loadedOn } : row;
      }),
    }));
  };
  const groups = groupByPerson(list.items.map((row) => ({ token: row, page: row.loadedOn })));

  return (
    <>
      <div className="space-y-3 px-4 pb-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <TokenPersonMenu
            people={people}
            picked={person}
            onPick={(picked) => {
              router.push(organizationTokensAddress(picked?.membershipId));
            }}
          />
        </div>
        {person && (
          <PersonCard
            person={person}
            onRevokedAll={() => {
              replace(withAllRevoked(list.items, person.membershipId, you, new Date()));
            }}
          />
        )}
      </div>
      {list.items.length === 0 ? (
        <div className="border-t border-line">
          {person ? (
            <EmptyNote icon={SearchX} title={`${person.name} has no access tokens`}>
              <p>Tokens they make on their Profile show here.</p>
            </EmptyNote>
          ) : (
            <EmptyNote icon={KeyRound} title="Nobody has made an access token yet">
              <p className="max-w-sm">
                People make access tokens on their Profile to let scripts call PaperStack's API as
                them. Every token shows here.
              </p>
            </EmptyNote>
          )}
        </div>
      ) : (
        <div role="table" aria-label="Access tokens" className="border-t border-line bg-surface">
          <TokenTableHead everyones />
          {groups.map(({ person: whose, tokens }, index) => (
            <div
              key={`${whose.membershipId} ${String(index)}`}
              role="rowgroup"
              aria-label={`${whose.name}’s tokens`}
            >
              <div role="row" className="border-b border-line bg-surface-2/60 px-4 py-2 sm:px-5">
                <div role="cell" className="flex min-w-0 items-center gap-2 text-sm">
                  <Avatar name={whose.name} size="sm" />
                  <span className="truncate font-medium">{whose.name}</span>
                  <span className="truncate text-xs text-ink-3">{whose.email}</span>
                </div>
              </div>
              {tokens.map((token) => (
                <AccessTokenRow
                  key={token.id}
                  token={token}
                  open={panel.isOpen(token)}
                  onOpen={panel.open}
                  links={
                    <RowLinks
                      token={token}
                      you={you}
                      onRevoked={(revoked) => {
                        replace([revoked]);
                      }}
                    />
                  }
                />
              ))}
            </div>
          ))}
          <MoreTokens paged={paged} />
        </div>
      )}
      <TokenPanel token={opened} open={panel.shown} onClose={panel.close}>
        {opened && (
          <OrganizationTokenDetails
            key={opened.id}
            token={opened}
            you={you}
            onRevoked={(revoked) => {
              replace([revoked]);
            }}
          />
        )}
      </TokenPanel>
    </>
  );
}
