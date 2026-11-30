'use client';

import { useState } from 'react';
import { createApiClient } from '@/lib/api/client';

type ApiClient = ReturnType<typeof createApiClient>;

/** One api call made through the shared browser-side client, answered with its data or error. */
type ApiCall = (api: ApiClient) => Promise<{ data?: unknown; error?: unknown; response: Response }>;

/**
 * Makes one api call for a button (such as cancel an invite, or move a document to the trash) and
 * turns the api's answer, its status and body, into what the page does next (`toOutcome`). When
 * the api didn't answer (a network failure, or a body that isn't JSON) the status is 0 and there
 * is no body.
 */
export async function runApiAction<Outcome>(
  call: ApiCall,
  toOutcome: (status: number, body: unknown) => Outcome | Promise<Outcome>,
): Promise<Outcome> {
  let status = 0;
  let body: unknown;
  try {
    const answer = await call(createApiClient());
    status = answer.response.status;
    body = answer.data ?? answer.error;
  } catch {
    // No answer: status 0, no body.
  }
  return toOutcome(status, body);
}

/**
 * One button's action: `run` calls it as {@link runApiAction} does, `busy` holds while the api
 * answers, then what came of it goes to `onOutcome`.
 */
export function useApiAction<Outcome>(
  call: ApiCall,
  toOutcome: (status: number, body: unknown) => Outcome,
  onOutcome: (outcome: Outcome) => void,
): { busy: boolean; run: () => void } {
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    void runApiAction(call, toOutcome).then((outcome) => {
      setBusy(false);
      onOutcome(outcome);
    });
  };
  return { busy, run };
}
