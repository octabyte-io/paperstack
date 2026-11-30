'use client';

import { Button } from '@paperstack/ui/components/button';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import {
  type AccessToken,
  type AccessTokenPage,
  listedToken,
  type ScopeChoice,
} from '@/access-tokens';
import type { Revoker } from '@/access-token-changes';
import { AccessTokenDetails } from '@/components/profile/access-token-details';
import { AccessTokenRow, TokenTableHead } from '@/components/profile/access-token-row';
import { MakeTokenDialog } from '@/components/profile/make-token-dialog';
import { MoreTokens, TokenPanel, useOpenToken } from '@/components/profile/token-panel';
import { usePagedList } from '@/components/use-paged-list';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';

/** The page of the person's tokens after `cursor`, or why it couldn't be loaded. */
async function loadPageAfter(cursor: string): Promise<AccessTokenPage | string | undefined> {
  const { data, error } = await createApiClient().GET('/api/v1/access-tokens', {
    params: { query: { cursor } },
  });
  return data ?? rateLimitedText(error);
}

/**
 * The Profile's Access tokens: the person's own tokens, newest made first, ended ones greyed until
 * they are swept, with "Show more" while there are more, and Make token, which puts the new token
 * at the top once made, then a line pointing to the API docs (in a new tab). Clicking a token
 * opens its details in the floating panel from the right, where it can be renamed or revoked. `scopes` is the checklist for their role; `email` names their
 * account for password managers; `you` names them (and their role) as a revoker.
 */
export function AccessTokens({
  firstPage,
  scopes,
  email,
  you,
}: {
  firstPage: AccessTokenPage;
  scopes: ScopeChoice[];
  email: string;
  you: Revoker;
}) {
  const paged = usePagedList<AccessToken>(firstPage, loadPageAfter);
  const { list, setList } = paged;
  const [making, setMaking] = useState(false);
  const panel = useOpenToken(list.items);
  const { opened } = panel;
  return (
    <div className="space-y-3">
      {list.items.length === 0 ? (
        <p className="text-sm text-ink-3">You haven't made any access tokens yet.</p>
      ) : (
        <div
          role="table"
          aria-label="Your access tokens"
          className="overflow-hidden rounded-ctl border border-line bg-surface"
        >
          <TokenTableHead />
          {list.items.map((token) => (
            <AccessTokenRow
              key={token.id}
              token={token}
              open={panel.isOpen(token)}
              onOpen={panel.open}
            />
          ))}
          <MoreTokens paged={paged} />
        </div>
      )}
      <Button
        onClick={() => {
          setMaking(true);
        }}
      >
        <Plus />
        Make token
      </Button>
      <p className="text-sm text-ink-3">
        Use your token with the API —{' '}
        <a
          href="/api/docs"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          read the API docs
        </a>
      </p>
      {making && (
        <MakeTokenDialog
          scopes={scopes}
          email={email}
          onMade={(made) => {
            setList((shown) => ({ ...shown, items: [listedToken(made), ...shown.items] }));
          }}
          onClose={() => {
            setMaking(false);
          }}
        />
      )}
      <TokenPanel token={opened} open={panel.shown} onClose={panel.close}>
        {opened && (
          <AccessTokenDetails
            key={opened.id}
            token={opened}
            you={you}
            onChanged={(changed) => {
              setList((shown) => ({
                ...shown,
                items: shown.items.map((each) => (each.id === changed.id ? changed : each)),
              }));
            }}
          />
        )}
      </TokenPanel>
    </div>
  );
}
