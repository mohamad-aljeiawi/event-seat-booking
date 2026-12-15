// A worker process that dies after its nth database write while settling a hold, with its
// transaction still open: PostgreSQL sees the connection drop and rolls the transaction back.
// Run by T3 as `node support/crashing-worker.ts <holdId> <n>`; exits with CRASH_EXIT_CODE.
import { settleHold } from '@app/release';

import { openDatabase } from './db.ts';

export const CRASH_EXIT_CODE = 70;

const [holdId = '', n = ''] = process.argv.slice(2);
if (import.meta.main) {
  let writes = 0;
  await settleHold(openDatabase(), holdId, {
    afterWrite: () => {
      writes += 1;
      if (writes === Number(n)) process.exit(CRASH_EXIT_CODE);
    },
  });
  process.exit(0);
}
