import { fileURLToPath } from 'node:url';

import { migrateToLatest, type MigrationReport } from '@app/core-db';

import type { Db } from './schema.ts';

const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));

export function migrate(db: Db): Promise<MigrationReport> {
  return migrateToLatest(db, MIGRATIONS);
}
