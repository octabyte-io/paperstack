# Email links use a set public address, not the request's

Everywhere else the api learns the visitor's scheme and host from the forwarded-request headers (ADR 0001), but links sent in emails start with the public address the self-hoster sets in `PUBLIC_URL`. We chose this because an email link outlives the request that caused it and is opened by someone else. If the address came from the request, an attacker could ask for a password reset for someone else with a forged `Host` or `X-Forwarded-Host`, and that person would get a real-looking reset link that leads to the attacker's site ("reset-link poisoning"). Some links are also made with no request at all, such as a rescue command run on the server.

## Considered Options

- **The address of the request that caused the email**: needs no setting, but is open to reset-link poisoning when the self-hoster's proxy passes the visitor's `Host` through, and has nothing to offer a command run on the server.
- **The address saved at setup**: needs no setting, but quietly goes stale when an install first tried at `http://localhost:3000` later moves behind a proxy at its real address.

## Consequences

- Email doesn't count as set up until `PUBLIC_URL` is set, so links never fall back to a guessed address.
- `PUBLIC_URL` is used only for links made outside a browser request. Sign-in cookies, the CSRF check and everything else still read the request's headers, so sign-in keeps working with no setting.
- A wrong `PUBLIC_URL` gives dead links instead of a refusal, so the test email shows the address, and the "Send test email" screen warns when it doesn't match the address in the browser bar.
