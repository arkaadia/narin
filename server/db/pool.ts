import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _narinPgPool: Pool | undefined;
}

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim() || process.env.PGHOST?.trim());
}

function buildPoolConfig() {
  if (process.env.DATABASE_URL?.trim()) {
    return {
      connectionString: process.env.DATABASE_URL.trim(),
      ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
      max: 12,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    };
  }
  return {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'narin_app',
    password: process.env.PGPASSWORD || 'narin_dev_password',
    database: process.env.PGDATABASE || 'narin_db',
    ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
    max: 12,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}

export function getPool(): Pool {
  if (!global._narinPgPool) {
    global._narinPgPool = new Pool(buildPoolConfig());
    global._narinPgPool.on('error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err);
    });
  }
  return global._narinPgPool;
}

export type AppPgDatabase = NodePgDatabase<typeof schema>;

export function getDb(): AppPgDatabase {
  return drizzle(getPool(), { schema });
}

export async function checkPostgresHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  if (!isPostgresConfigured()) {
    return {
      configured: false,
      connected: false,
      error: 'DATABASE_URL or PGHOST is not configured.',
    };
  }
  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : 'PostgreSQL connection failed',
    };
  }
}

export async function closePool(): Promise<void> {
  if (global._narinPgPool) {
    await global._narinPgPool.end();
    global._narinPgPool = undefined;
  }
}
