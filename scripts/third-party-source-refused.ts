// Why `pnpm third-party-source` cannot make the archive: every part of it throws this, and the command
// says its message to whoever runs it instead of a stack trace.

/** A reason the archive cannot be made, said to whoever runs the command. */
export class Refused extends Error {}
