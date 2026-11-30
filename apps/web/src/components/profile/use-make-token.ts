'use client';

import type { CalendarDay } from '@paperstack/ui/components/calendar';
import { useState } from 'react';
import { type ExpiryChoice, firstExpiry, type NewAccessToken, type Scope } from '@/access-tokens';
import { createApiClient } from '@/lib/api/client';
import {
  type MakeTokenBody,
  makeTokenBody,
  type MakeTokenFormState,
  makeTokenProblemToFormState,
} from '@/make-token-form-state';

/** Sends `body` to `POST /api/v1/access-tokens`: the token made, or what the form shows next. */
async function makeToken(body: MakeTokenBody): Promise<NewAccessToken | MakeTokenFormState> {
  try {
    const { data, error, response } = await createApiClient().POST('/api/v1/access-tokens', {
      body,
    });
    return data ?? makeTokenProblemToFormState(error, response.headers.get('retry-after'));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return makeTokenProblemToFormState(undefined, null);
  }
}

/**
 * The Make token form: what is typed and picked, the problems to show, and `submit`, which checks
 * the form, sends it and hands the token made to `onMade`. The token itself is never kept here.
 */
export function useMakeToken(onMade: (made: NewAccessToken) => void) {
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [expiry, setExpiry] = useState<ExpiryChoice>(firstExpiry);
  const [customDay, setCustomDay] = useState<CalendarDay | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [failure, setFailure] = useState<MakeTokenFormState>();
  const [busy, setBusy] = useState(false);

  /** Forgets the problem shown on `field`, now that it changed. */
  const edited = (field: keyof MakeTokenFormState['fieldErrors']) => {
    setFailure(
      (shown) => shown && { ...shown, fieldErrors: { ...shown.fieldErrors, [field]: undefined } },
    );
  };

  return {
    name,
    scopes,
    expiry,
    customDay,
    currentPassword,
    failure,
    busy,
    setName: (value: string) => {
      setName(value);
      edited('name');
    },
    toggleScope: (scope: Scope, picked: boolean) => {
      setScopes((shown) => (picked ? [...shown, scope] : shown.filter((each) => each !== scope)));
      edited('scopes');
    },
    setExpiry: (value: ExpiryChoice) => {
      setExpiry(value);
      edited('expiry');
    },
    setCustomDay: (day: CalendarDay | null) => {
      setCustomDay(day);
      edited('expiry');
    },
    setCurrentPassword: (value: string) => {
      setCurrentPassword(value);
      edited('currentPassword');
    },
    submit: () => {
      if (busy) return;
      const checked = makeTokenBody(
        { name, scopes, expiry, customDay, currentPassword },
        new Date(),
      );
      if (!('body' in checked)) {
        setFailure(checked);
        return;
      }
      setBusy(true);
      setFailure(undefined);
      void makeToken(checked.body).then((result) => {
        setBusy(false);
        if ('token' in result) onMade(result);
        else setFailure(result);
      });
    },
  };
}

export type MakeTokenForm = ReturnType<typeof useMakeToken>;
