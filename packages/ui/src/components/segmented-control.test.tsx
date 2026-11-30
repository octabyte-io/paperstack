import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from './segmented-control';

afterEach(() => {
  cleanup();
});

const answers = [
  { value: null, label: 'Not set' },
  { value: true, label: 'Yes' },
  { value: false, label: 'No' },
] as const;

describe('the segmented control', () => {
  it('names its group, marks the chosen part and reports a tap on another', async () => {
    const onChange = vi.fn<(value: boolean | null) => void>();
    render(<SegmentedControl label="Paid" parts={answers} value={true} onChange={onChange} />);

    const group = screen.getByRole('radiogroup', { name: 'Paid' });
    expect(
      screen.getAllByRole('radio').map((part) => [part.textContent, part.ariaChecked]),
    ).toEqual([
      ['Not set', 'false'],
      ['Yes', 'true'],
      ['No', 'false'],
    ]);
    await userEvent.click(screen.getByRole('radio', { name: 'No' }));

    expect(onChange).toHaveBeenCalledWith(false);
    expect(group.getAttribute('aria-hidden')).toBeNull();
  });

  it('is only a picture without onChange: hidden from assistive tech and not reachable', () => {
    render(<SegmentedControl label="Paid" parts={answers} value={null} />);

    expect(screen.queryByRole('radiogroup')).toBeNull();
    const group = screen.getByRole('radiogroup', { hidden: true });
    expect(group.getAttribute('aria-hidden')).toBe('true');
    expect(group.hasAttribute('inert')).toBe(true);
  });
});
