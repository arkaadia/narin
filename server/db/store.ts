import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSchema } from '../../src/types/ecommerce.ts';
import { createInitialSeed } from './seed.ts';
import { ensureVirtualFittingInMemoryStore } from '../modules/virtual-fitting/services/virtualFittingService.ts';

const DEFAULT_STORE_PATH = path.join(path.resolve(process.cwd(), 'data'), 'store.json');

function resolveStorePath(): string {
  return process.env.NARIN_STORE_PATH ? path.resolve(process.env.NARIN_STORE_PATH) : DEFAULT_STORE_PATH;
}

let cachedStore: DatabaseSchema | null = null;
let cachedStorePath: string | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function ensureDataDir(storePath: string) {
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function loadStore(): DatabaseSchema {
  const storePath = resolveStorePath();
  if (cachedStore && cachedStorePath === storePath) return cachedStore;
  ensureDataDir(storePath);
  if (fs.existsSync(storePath)) {
    try {
      const raw = fs.readFileSync(storePath, 'utf-8');
      const parsed = JSON.parse(raw) as DatabaseSchema;
      if (!Array.isArray(parsed.systemUpdates)) {
        parsed.systemUpdates = [];
      }
      if (!Array.isArray(parsed.inventoryMovements)) {
        parsed.inventoryMovements = [];
      }
      if (!Array.isArray(parsed.siteVisits)) {
        parsed.siteVisits = [];
      }
      ensureVirtualFittingInMemoryStore(parsed);
      cachedStore = parsed;
      cachedStorePath = storePath;
      return cachedStore;
    } catch (err) {
      console.error('Failed to read store.json, initializing fresh seed:', err);
    }
  }
  cachedStore = createInitialSeed();
  cachedStorePath = storePath;
  persistStoreSync(cachedStore);
  return cachedStore;
}

function persistStoreSync(data: DatabaseSchema) {
  const storePath = resolveStorePath();
  ensureDataDir(storePath);
  const tmpPath = `${storePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, storePath);
}

/**
 * Runs an atomic read-modify-write transaction serialized via an in-process mutex queue.
 * Ensures inventory checks, order creation, and admin edits remain consistent under concurrency.
 */
export function withTransaction<T>(mutator: (db: DatabaseSchema) => T | Promise<T>): Promise<T> {
  const next = writeQueue.then(async () => {
    const db = loadStore();
    const snapshot = JSON.stringify(db);
    try {
      const result = await mutator(db);
      persistStoreSync(db);
      return result;
    } catch (err) {
      // Rollback in-memory state if mutator throws
      cachedStore = JSON.parse(snapshot) as DatabaseSchema;
      throw err;
    }
  });
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}
