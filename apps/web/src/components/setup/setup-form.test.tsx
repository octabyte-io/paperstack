// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SetupForm } from '@/components/setup/setup-form';

// The setup form tells whoever runs the server that `paperstack setup` does the same with no code.

describe('the setup form', () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
  });

  it.each(['light', 'dark'])(
    'says setup can also be done on the server, under the setup code, in %s mode',
    (theme) => {
      document.documentElement.dataset.theme = theme;
      render(<SetupForm />);

      const hint = screen.getByText(/^Or run/);
      expect(hint.textContent).toBe(
        'Or run docker compose exec api paperstack setup on the server',
      );
      expect(
        screen.getByLabelText('Setup code').compareDocumentPosition(hint) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        hint.compareDocumentPosition(screen.getByLabelText('Organization name')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    },
  );
});
