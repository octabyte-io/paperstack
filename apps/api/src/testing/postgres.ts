import { randomUUID } from 'node:crypto';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { inject } from 'vitest';
import type { TestProject } from 'vitest/node';
import { migrateDatabase } from '../database/migrate.js';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The run's test Postgres, as the address of its `postgres` database (to create and drop others). */
    testPostgresUrl: string;
  }
}

/** The database each test database is copied from, migrated once per test run. */
const migratedTemplate = 'paperstack_migrated';

/** Which test file holds each plugin name whose data (and so its server-wide logins) it sets up. */
export const pluginNamesTable = 'test_plugin_names';

/**
 * Vitest global setup: one throwaway Postgres 18 for the whole test run (never the developer's
 * database) holding a migrated template database, stopped when the run ends. Test files never
 * share a database: each one makes its own with `startTestDatabase`.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container = await new PostgreSqlContainer('postgres:18-alpine')
    // Every test api at once keeps its own pool open here; tests never need data to survive a crash.
    .withCommand(['postgres', '-c', 'max_connections=1000', '-c', 'fsync=off'])
    .start();
  const serverUrl = urlOfDatabase(container.getConnectionUri(), 'postgres');
  await queryTestDatabase(serverUrl, `create database ${migratedTemplate}`);
  await migrateDatabase(urlOfDatabase(serverUrl, migratedTemplate));
  await queryTestDatabase(serverUrl, `alter database ${migratedTemplate} is_template true`);
  await queryTestDatabase(
    serverUrl,
    `create table ${pluginNamesTable} (name text primary key, file text not null)`,
  );
  project.provide('testPostgresUrl', serverUrl);
  return async () => {
    await container.stop();
  };
}

/** A database of its own on the run's test Postgres. */
export interface TestDatabase {
  getConnectionUri(): string;
  /** Drops the database, cutting off whatever is still connected to it. */
  stop(): Promise<void>;
}

/** A fresh database with every migration applied and no rows, for one test file (or `describe`). */
export function startTestDatabase(): Promise<TestDatabase> {
  return createTestDatabase(migratedTemplate);
}

/** A fresh database with no tables at all, for tests of migrating and upgrading. */
export function startEmptyTestDatabase(): Promise<TestDatabase> {
  return createTestDatabase('template0');
}

/**
 * A fresh database copied from `source` as it is now (Postgres's template copy), so `source` can
 * go on changing. Nothing may be connected to `source` while it is copied.
 */
export function copyTestDatabase(source: TestDatabase): Promise<TestDatabase> {
  return createTestDatabase(new URL(source.getConnectionUri()).pathname.slice(1));
}

async function createTestDatabase(template: string): Promise<TestDatabase> {
  const serverUrl = inject('testPostgresUrl');
  const name = `test_${randomUUID().replaceAll('-', '')}`;
  await queryTestDatabase(serverUrl, `create database ${name} template ${template}`);
  const url = urlOfDatabase(serverUrl, name);
  return {
    getConnectionUri: () => url,
    async stop() {
      await queryTestDatabase(serverUrl, `drop database if exists ${name} with (force)`);
    },
  };
}

function urlOfDatabase(serverUrl: string, name: string): string {
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

/** Runs one SQL statement against a test database on its own short-lived connection. */
export async function queryTestDatabase(
  databaseUrl: string,
  statement: string,
  values: unknown[] = [],
): Promise<Record<string, unknown>[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query<Record<string, unknown>>(statement, values)).rows;
  } finally {
    await client.end();
  }
}
