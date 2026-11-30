// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, it } from 'vitest';
import { expectLearnMore } from '@/testing/learn-more';
import { EmailSettings } from './email-settings';

afterEach(cleanup);

describe('the Settings › Email page', () => {
  it('links to the Email page of the User guide', () => {
    render(<EmailSettings page="failed" ownEmail="jane@acme.com" />);

    expectLearnMore(document.body, { topic: 'email', page: 'user/email.md' });
  });
});
