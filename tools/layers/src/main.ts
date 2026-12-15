import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { checkAll, type Violation } from './rules.ts';
import { loadWorkspace } from './workspace.ts';

const { values } = parseArgs({ options: { root: { type: 'string' } } });
const root = resolve(values.root ?? '.');
if (!existsSync(resolve(root, 'pnpm-workspace.yaml'))) {
  console.error(`layers: no pnpm-workspace.yaml in ${root}`);
  process.exit(2);
}

const members = loadWorkspace(root);
const violations = checkAll(root, members);
const imports = members.reduce(
  (n, m) => n + m.sources.reduce((k, s) => k + s.imports.length, 0),
  0,
);
const summary = `layers: ${members.length} members, ${imports} imports checked, ${violations.length} violations`;

if (violations.length === 0) {
  console.log(`✓ ${summary}`);
} else {
  console.log(`${format(violations)}✗ ${summary}`);
  process.exitCode = 1;
}

function format(list: readonly Violation[]): string {
  let out = '';
  let previous: string | undefined;
  for (const v of list) {
    if (v.member !== previous) {
      out += `${v.member}\n\n`;
      previous = v.member;
    }
    out += `[${v.rule}] ${v.message}\n      fix: ${v.fix}\n      at ${v.file}:${v.line}\n\n`;
  }
  return out;
}
