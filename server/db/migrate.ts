import path from 'node:path';
import dotenv from 'dotenv';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { closePool, getDb, isPostgresConfigured } from './pool.ts';

dotenv.config();

export async function runMigrations() {
  if (!isPostgresConfigured()) {
    throw new Error('DATABASE_URL or PGHOST must be set before running PostgreSQL migrations.');
  }
  const db = getDb();
  const migrationsFolder = path.resolve(process.cwd(), 'drizzle');
  await migrate(db, { migrationsFolder });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations()
    .then(async () => {
      console.log('PostgreSQL Drizzle migrations applied successfully.');
      await closePool();
    })
    .catch(async (err) => {
      console.error('Migration failed:', err);
      await closePool();
      process.exit(1);
    });
}
