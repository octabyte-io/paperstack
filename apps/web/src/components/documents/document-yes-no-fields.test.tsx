// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Document } from '@/document-list';
import type { Field } from '@/field-list';
import { fieldsApi as api, resetFieldsApi } from '@/testing/fields-api';
import { fieldsCard, invoice, lines, showFieldsCard } from '@/testing/fields-panel';
import { fakeScreenWidth } from '@/testing/screen-width';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

vi.mock('@/lib/api/client', async () => ({
  createApiClient: (await import('@/testing/fields-api')).fakeFieldsClient,
}));

const vendor: Field = { id: 'f2', name: 'Vendor', type: 'text', documentCount: 0 };
const paid: Field = { id: 'f7', name: 'Paid', type: 'yes_no', documentCount: 0 };

/** "Water bill" with Vendor filled in and Paid answered `answer`. */
const answered = (answer: boolean): Document => ({
  ...invoice,
  values: [...invoice.values, { fieldId: 'f7', value: answer }],
});

beforeEach(() => {
  resetFieldsApi([vendor, paid], invoice);
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The Paid switch, once the field list has come. */
const paidSwitch = async () => screen.findByRole('radiogroup', { name: 'Paid' });

/** The part of the Paid switch that is on. */
async function chosen() {
  const parts = within(await paidSwitch()).getAllByRole('radio');
  return parts
    .filter((part) => part.getAttribute('aria-checked') === 'true')
    .map((part) => part.textContent);
}

describe('a yes/no value in the Fields card', () => {
  it('shows "Not set" on an untouched document, never "No"', async () => {
    showFieldsCard();

    expect(await chosen()).toEqual(['Not set']);
    expect(
      within(await paidSwitch())
        .getAllByRole('radio')
        .map((part) => part.textContent),
    ).toEqual(['Not set', 'Yes', 'No']);
  });

  it('shows a kept "No" as No', async () => {
    showFieldsCard(answered(false));

    expect(await chosen()).toEqual(['No']);
  });

  it('saves Yes with one PUT of true on one tap', async () => {
    const user = showFieldsCard();

    await user.click(within(await paidSwitch()).getByRole('radio', { name: 'Yes' }));

    expect(await chosen()).toEqual(['Yes']);
    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PUT', path: '/api/v1/documents/d1/fields/f7', body: { value: true } },
      ]);
    });
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('saves No with one PUT of false', async () => {
    const user = showFieldsCard(answered(true));

    await user.click(within(await paidSwitch()).getByRole('radio', { name: 'No' }));

    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'PUT', path: '/api/v1/documents/d1/fields/f7', body: { value: false } },
      ]);
    });
    expect(await chosen()).toEqual(['No']);
  });

  it('clears with one DELETE on "Not set"', async () => {
    const user = showFieldsCard(answered(false));

    await user.click(within(await paidSwitch()).getByRole('radio', { name: 'Not set' }));

    await waitFor(() => {
      expect(api.sent).toEqual([{ method: 'DELETE', path: '/api/v1/documents/d1/fields/f7' }]);
    });
    expect(await chosen()).toEqual(['Not set']);
  });

  it('sends nothing on tapping the part already on', async () => {
    const user = showFieldsCard(answered(true));

    await user.click(within(await paidSwitch()).getByRole('radio', { name: 'Yes' }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(api.sent).toEqual([]);
  });

  it('puts the answer back and shows the error when the save fails', async () => {
    api.refusal = { status: 403, code: 'not_allowed', detail: 'Not allowed.' };
    const user = showFieldsCard(answered(true));

    await user.click(within(await paidSwitch()).getByRole('radio', { name: 'No' }));

    expect(await screen.findByText(/'Paid' wasn't saved\./u)).toBeTruthy();
    expect(await chosen()).toEqual(['Yes']);
  });

  it('says "This field was deleted" and drops the field when the api no longer has it', async () => {
    api.refusal = { status: 404, code: 'field_not_found', detail: 'No such field.' };
    const user = showFieldsCard();

    await user.click(within(await paidSwitch()).getByRole('radio', { name: 'Yes' }));

    expect(await screen.findByText('This field was deleted')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Paid' })).toBeNull();
  });

  it('shows a Viewer the answer as plain text with no switch', async () => {
    showFieldsCard(answered(false), false);

    expect(lines(await fieldsCard())).toEqual(['Vendor: City Water', 'Paid: No']);
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('hides a not-set answer from a Viewer', async () => {
    showFieldsCard(invoice, false);

    expect(lines(await fieldsCard())).toEqual(['Vendor: City Water']);
  });
});
