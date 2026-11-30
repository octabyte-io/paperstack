// The flags of `paperstack dev`, the one list of them: the command reads its arguments by it, and the
// repo's docs check (scripts/docs/paperstack-lines.ts) holds the Developer guide's lines to it.

/** Each flag of `paperstack dev`, as `node:util`'s `parseArgs` takes it: a port number, or on/off. */
export const devFlags = {
  port: { type: 'string' },
  'mail-port': { type: 'string' },
  fresh: { type: 'boolean' },
  verbose: { type: 'boolean' },
} as const;

/** `paperstack dev`'s usage line: `paperstack dev [--port <n>] … [--fresh] …`. */
export const devUsage = `paperstack dev ${Object.entries(devFlags)
  .map(([flag, { type }]) => (type === 'string' ? `[--${flag} <n>]` : `[--${flag}]`))
  .join(' ')}`;
