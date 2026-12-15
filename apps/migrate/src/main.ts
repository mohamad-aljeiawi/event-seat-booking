import { migrate, seed } from '@app/database';

import { createDb } from './setup.ts';

const db = createDb();
try {
  const { applied } = await migrate(db);
  console.log(
    applied.length === 0 ? 'migrate: up to date' : `migrate: applied ${applied.join(', ')}`,
  );
  const { eventCreated, seatsCreated } = await seed(db);
  console.log(
    eventCreated || seatsCreated > 0
      ? `seed: created the event: ${eventCreated}, seats created: ${seatsCreated}`
      : 'seed: already in place, nothing changed',
  );
} catch (error) {
  console.error('migrate: failed', error);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
