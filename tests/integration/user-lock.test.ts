import type { Db } from '@app/database';
import { lockUser } from '@app/seats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase } from '../support/db.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The per-user lock in @app/seats: one user's requests run one after the other; other users'
// requests do not wait for them.
describe('per-user lock', () => {
  let db: Db;

  beforeAll(() => {
    db = openDatabase();
  });
  afterAll(() => db.destroy());

  it('makes a second transaction of the same user wait for the first to end', async () => {
    const log: string[] = [];
    const first = db.transaction().execute(async (tx) => {
      await lockUser(tx, 'محمد');
      log.push('first locked');
      await pause(600);
      log.push('first ending');
    });
    await pause(150);
    const second = db.transaction().execute(async (tx) => {
      await lockUser(tx, 'محمد');
      log.push('second locked');
    });
    const other = db.transaction().execute(async (tx) => {
      await lockUser(tx, 'alice');
      log.push('other user locked');
    });
    await Promise.all([first, second, other]);
    expect(log).toEqual(['first locked', 'other user locked', 'first ending', 'second locked']);
  });

  it('releases the lock when the transaction rolls back', async () => {
    await expect(
      db.transaction().execute(async (tx) => {
        await lockUser(tx, 'bob');
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    const started = performance.now();
    await db.transaction().execute((tx) => lockUser(tx, 'bob'));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
