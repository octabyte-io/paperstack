// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForgotPasswordForm } from '@/components/forgot-password/forgot-password-form';

// The api answers that it can't send email.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () => ({
    POST: () =>
      Promise.resolve({
        response: new Response(null, { status: 409 }),
        error: {
          type: 'about:blank',
          title: 'Email is not set up',
          status: 409,
          detail: "This server can't send email.",
          code: 'email_not_set_up',
        },
      }),
  }),
}));

afterEach(cleanup);

describe('the forgot-password card', () => {
  it('points whoever runs the server to the Server guide when email isn’t set up', async () => {
    render(<ForgotPasswordForm />);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ann@example.com' } });
    fireEvent.submit(screen.getByRole('button', { name: /send reset link/i }));

    expect(
      await screen.findByText('(see ‘Locked out?’ on the Email page of the Server guide).'),
    ).toBeDefined();
    expect(document.body.textContent).not.toContain('README');
  });
});
