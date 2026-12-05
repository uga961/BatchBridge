import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema.js';

export type Database = LibSQLDatabase<typeof schema>;

export interface DbContext {
  client: Client;
  db: Database;
}

const writeQueues = new WeakMap<Client, Promise<unknown>>();

function runSerializedWrite<T>(client: Client, fn: () => Promise<T>): Promise<T> {
  const prev = writeQueues.get(client) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  writeQueues.set(
    client,
    next.catch(() => undefined),
  );
  return next;
}

function isSqliteBusyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const message = (err as { message?: string }).message ?? '';
  return code === 'SQLITE_BUSY' || message.includes('SQLITE_BUSY');
}

export async function createDatabase(
  url: string,
  authToken?: string,
): Promise<DbContext> {
  const client = createClient({
    url,
    authToken: authToken || undefined,
  });

  // Enforce foreign keys and reasonable busy timeout on SQLite/libSQL connections
  await client.execute('PRAGMA foreign_keys = ON;');
  if (url.startsWith('file:')) {
    await client.execute('PRAGMA journal_mode = WAL;');
    await client.execute('PRAGMA busy_timeout = 5000;');
  }

  const db = drizzle(client, { schema });
  return { client, db };
}

/**
 * Executes a callback inside a libSQL write transaction (BEGIN IMMEDIATE).
 * Serializes in-process writers per client and retries transient SQLITE_BUSY errors
 * so concurrent requests receive clean domain responses rather than 500 lock errors.
 */
export async function withImmediateTransaction<T>(
  ctx: DbContext,
  fn: (tx: Database) => Promise<T>,
  maxBusyRetries = 5,
): Promise<T> {
  return runSerializedWrite(ctx.client, async () => {
    let attempt = 0;
    while (true) {
      try {
        const txClient = await ctx.client.transaction('write');
        const txDb = drizzle(txClient as unknown as Client, { schema });
        try {
          const result = await fn(txDb);
          await txClient.commit();
          return result;
        } catch (error) {
          await txClient.rollback();
          throw error;
        }
      } catch (err) {
        if (isSqliteBusyError(err) && attempt < maxBusyRetries) {
          attempt += 1;
          const jitterMs = 15 * attempt + Math.floor(Math.random() * 20);
          await new Promise((r) => setTimeout(r, jitterMs));
          continue;
        }
        throw err;
      }
    }
  });
}
