// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StackStatusList, StackStatusSummary } from '@/components/stack-status-list';
import type { StackStatus } from '@/stack-status';

const allUp: StackStatus = {
  web: 'up',
  api: 'up',
  apiVersion: '1.2.3',
  database: 'up',
  storage: 'up',
  queue: 'up',
};

afterEach(cleanup);

/** The rows as `{ Web: 'Up', ... }`, read from what is on screen. */
function rows(): Record<string, string> {
  const shown: Record<string, string> = {};
  for (const row of screen.getAllByRole('listitem')) {
    const name = row.getAttribute('data-check') ?? '';
    shown[name] = row.textContent.replace(name, '').replace(/Version.*/, '');
  }
  return shown;
}

describe('the status rows', () => {
  it('end with a Queue server row', () => {
    render(<StackStatusList stack={{ ...allUp, queue: 'down' }} />);

    expect(rows()).toEqual({
      Web: 'Up',
      API: 'Up',
      Database: 'Up',
      Storage: 'Up',
      'Queue server': 'Down',
    });
  });

  it('show the queue server unknown when the api does not say', () => {
    render(<StackStatusList stack={{ ...allUp, queue: 'unknown' }} />);

    expect(rows()['Queue server']).toBe('Unknown');
  });
});

describe('the status summary', () => {
  it('says everything is running when the queue server is up too', () => {
    render(<StackStatusSummary stack={allUp} />);

    expect(screen.getByText('Everything is running')).toBeDefined();
  });

  it('says what still works and what to check when only the queue server is down', () => {
    render(<StackStatusSummary stack={{ ...allUp, queue: 'down' }} />);

    expect(screen.getByText('Something is wrong')).toBeDefined();
    expect(
      screen.getByText(
        'The queue server is not answering. New thumbnails and file text wait until it is back. Documents still open and upload. Check that the valkey container is running.',
      ),
    ).toBeDefined();
  });

  it('names storage before the queue server when both are down', () => {
    render(<StackStatusSummary stack={{ ...allUp, storage: 'down', queue: 'down' }} />);

    expect(screen.getByText(/^Storage is not answering/)).toBeDefined();
  });
});
