// The SDK's `/data` entry: what a plugin's Drizzle tables (its plugin data) are declared with, and
// the type of `ctx.db`. It needs `drizzle-orm`, which only plugins that keep data install (as a
// dev and peer dependency: PaperStack supplies its own copy at run time). Declare each table with
// Drizzle's `pgTable` and `organizationId()`, make the SQL with `drizzle-kit generate` into the
// plugin's `migrations/` folder and ship it; PaperStack runs it in the plugin's own schema at
// install and as it starts after an upgrade. The rules for `ctx.db` are on `PluginDatabase`.
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

export { organizationId, organizationSetting } from './organization-id.js';

declare module '../plugin.js' {
  /** `ctx.db` is a Drizzle handle for node-postgres, on the plugin's own schema. */
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- merged into the main entry's own
  interface PluginDatabase extends NodePgDatabase {}
}
