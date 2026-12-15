import { healthResponseSchema } from '@app/contracts';

import { api } from '../support/api.ts';
import { connectWorkers } from '../support/workers.ts';

// The load scenario (1,000 users, holds and confirms, the report) comes with the feature tasks.
// For now this checks that the API it will run against is up.

// The load runs with the workers on: end any pause a test run left behind, without waiting for
// its lease to run out.
const workers = connectWorkers();
try {
  await workers.resume();
} finally {
  await workers.close();
}

const { status, body } = await api('GET', '/health', { userId: 'load' });
const health = healthResponseSchema.safeParse(body);
if (status !== 200 || !health.success) {
  console.error(`load: the API is not healthy (HTTP ${status}). Is docker compose up running?`);
  process.exitCode = 1;
} else {
  console.log(`load: API healthy (${health.data.instance}). No load scenario yet.`);
}
