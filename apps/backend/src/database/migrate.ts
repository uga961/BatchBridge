import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { loadEnv } from '../config/env.js';
import { createDatabase, type DbContext } from './client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(
  __dirname,
  '../../../../database/migrations',
);

export async function runMigrations(
  ctx: DbContext,
  migrationsFolder: string = DEFAULT_MIGRATIONS_DIR,
): Promise<void> {
  await migrate(ctx.db, { migrationsFolder });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const env = loadEnv();
  const ctx = await createDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN);
  try {
    await runMigrations(ctx);
    console.log('Database migrations applied successfully.');
  } finally {
    ctx.client.close();
  }
}
