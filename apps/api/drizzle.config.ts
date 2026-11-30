import { defineConfig } from 'drizzle-kit';

// Migrations are generated with `drizzle-kit generate` and committed; never `push`ed.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/*.ts',
  out: './drizzle',
});
