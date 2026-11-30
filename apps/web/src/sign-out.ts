import { signedOutAddress } from './sign-in-address';

/**
 * Ends the session on the server, then goes to the sign-in page with "You're signed out". A
 * session that had already ended (`401`) is signed out all the same; if the api couldn't end it,
 * the sign-in page sends the still signed-in person back home.
 */
export async function signOut({
  endSession,
  go,
}: {
  /** Asks the api to end the session. */
  endSession: () => Promise<unknown>;
  /** Leaves the page for `address`. */
  go: (address: string) => void;
}): Promise<void> {
  try {
    await endSession();
  } catch {
    // No answer: the sign-in page decides where the person really stands.
  }
  go(signedOutAddress);
}
