import pg from 'pg';
import type { PoolClient } from 'pg';
import type { Logger } from '../common/logger.js';

export interface SqlQuery {
  text: string;
  values: unknown[];
}

/** Anything that runs SQL: the pool, or the one connection of a transaction. */
export type SqlExecutor = Pick<PoolClient, 'query'>;

export class Database {
  private readonly pool: pg.Pool;

  constructor(connectionString: string, applicationName: string, maxConnections: number, logger: Logger) {
    this.pool = new pg.Pool({
      connectionString,
      application_name: applicationName,
      max: maxConnections,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 15_000,
      // The server's own timeout does not help when the network drops the connection silently.
      query_timeout: 20_000,
    });
    // Without a listener, an idle connection that the server closes would end the process.
    this.pool.on('error', (error) => logger.warn({ error }, 'idle database connection lost'));
  }

  async rows<Row extends pg.QueryResultRow>(query: SqlQuery): Promise<Row[]> {
    const result = await this.pool.query<Row>(query);
    return result.rows;
  }

  async transaction<T>(work: (client: SqlExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let failure: Error | undefined;
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      await client.query('ROLLBACK').then(
        () => (failure = undefined),
        () => undefined,
      );
      throw error;
    } finally {
      // A connection that could not even roll back is broken: passing the error removes it from the pool.
      client.release(failure);
    }
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
