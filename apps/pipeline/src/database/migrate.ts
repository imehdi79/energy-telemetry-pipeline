import pg from 'pg';
import { errorMessage } from '../common/errors.js';
import type { Logger } from '../common/logger.js';
import { MIGRATIONS } from './migrations/index.js';
import type { Migration } from './migrations/index.js';

/** Any constant works, as long as nothing else in the database takes the same advisory lock. */
const LOCK_KEY = 7_201_744_001;

export function pendingMigrations(
  all: readonly Migration[],
  applied: ReadonlySet<number>,
): readonly Migration[] {
  return all.filter((migration) => !applied.has(migration.id)).toSorted((a, b) => a.id - b.id);
}

/** Brings the schema up to date and returns the names of the migrations it applied. */
export async function migrateDatabase(connectionString: string, logger: Logger): Promise<string[]> {
  // The extension gets a session of its own: its functions only load in sessions opened after it exists.
  await withLock(connectionString, createExtension);
  return withLock(connectionString, async (client) => {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id         integer     PRIMARY KEY,
      name       text        NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<{ id: number }>('SELECT id FROM schema_migrations');
    const pending = pendingMigrations(MIGRATIONS, new Set(rows.map((row) => row.id)));
    for (const migration of pending) {
      await applyMigration(client, migration);
      logger.info({ id: migration.id, name: migration.name }, 'migration applied');
    }
    return pending.map((migration) => migration.name);
  });
}

/** The lock belongs to the session: a second `migrate` waits for it, then finds nothing left to do. */
async function withLock<T>(connectionString: string, use: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    return await use(client);
  } finally {
    await client.end();
  }
}

async function createExtension(client: pg.Client): Promise<void> {
  try {
    await client.query('CREATE EXTENSION IF NOT EXISTS timescaledb');
  } catch (error) {
    throw new Error(
      `The timescaledb extension is missing and could not be created (${errorMessage(error)}). ` +
        'Create it once as a superuser, then run migrate again.',
      { cause: error },
    );
  }
}

async function applyMigration(client: pg.Client, migration: Migration): Promise<void> {
  await client.query('BEGIN');
  try {
    for (const statement of migration.statements) await client.query(statement);
    await client.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [
      migration.id,
      migration.name,
    ]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
