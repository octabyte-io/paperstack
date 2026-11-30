import { defineConfig } from 'drizzle-kit';

// The plugin's migrations are made with `pnpm db:generate` (drizzle-kit) and shipped in
// `migrations/`; PaperStack runs them at install and as it starts after an upgrade, never undone.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/data/tagged-documents.ts',
  out: './migrations',
});
