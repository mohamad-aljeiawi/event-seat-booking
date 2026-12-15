import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DB_ENUMS } from '../../../packages/database/src/enums.ts';
import { compare, replay } from './enums.ts';

const folder = join(import.meta.dirname, '../../../packages/database/migrations');
const files = readdirSync(folder)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(folder, name), 'utf8') }));

const { types, findings } = replay(files);
const problems = [...findings.map((f) => `${f.file}: ${f.message}`), ...compare(types, DB_ENUMS)];

if (problems.length === 0) {
  console.log(`✓ enums: ${types.size} enum types, migrations and DB_ENUMS agree`);
} else {
  for (const p of problems) console.log(`✗ ${p}`);
  console.log('fix: the migrations are the truth; make packages/database/src/enums.ts match them');
  process.exitCode = 1;
}
