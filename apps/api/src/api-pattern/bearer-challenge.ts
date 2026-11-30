/**
 * The `WWW-Authenticate` header telling a caller to send an access token as `Bearer` (RFC 6750),
 * with the error that made the call fail and the scope it lacked, when there is one. Every `401`
 * carries at least the bare challenge.
 */
export function bearerChallenge(
  error?: 'invalid_request' | 'invalid_token' | 'insufficient_scope',
  scope?: string,
): string {
  const parts = ['realm="paperstack"'];
  if (error) parts.push(`error="${error}"`);
  if (scope) parts.push(`scope="${scope}"`);
  return `Bearer ${parts.join(', ')}`;
}
